import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { createPool } from "../src/db.js";

process.env.DATABASE_URL ??= "postgresql://tradeos:tradeos@127.0.0.1:5432/tradeos_ci";
const pool = createPool();
const app = buildApp(pool);

beforeAll(async () => {
  await app.ready();
});

beforeEach(async () => {
  await pool.query("TRUNCATE TABLE app_users, businesses CASCADE");
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

describe("identity, onboarding and flexible-unit catalog", () => {
  it("registers an owner, creates a business/catalog and sells a glass from ml stock", async () => {
    const owner = await register("owner@tradeos.test", "owner-device");

    const businessResponse = await app.inject({
      method: "POST",
      url: "/v1/onboarding/business",
      headers: bearer(owner.accessToken),
      payload: {
        name: "Accra Test Spot",
        businessType: "DRINKING_SPOT",
        branchName: "Osu Main",
      },
    });
    expect(businessResponse.statusCode).toBe(201);
    const businessBody = businessResponse.json<{
      business: { id: string };
      branch: { id: string };
      owner: { role: string };
    }>();
    expect(businessBody.owner.role).toBe("OWNER");

    const catalogResponse = await app.inject({
      method: "POST",
      url: "/v1/catalog/items",
      headers: bearer(owner.accessToken),
      payload: {
        businessId: businessBody.business.id,
        name: "750ml Whisky",
        sku: "WHISKY-750",
        kind: "PRODUCT",
        trackStock: true,
        stockUnitCode: "ml",
        units: [
          { code: "ml", label: "Millilitre", canStock: true },
          { code: "bottle", label: "Bottle", canPurchase: true, canSell: true, defaultSalePriceMinor: 15000 },
          { code: "glass", label: "Glass", canSell: true, defaultSalePriceMinor: 1800 },
        ],
        conversions: [
          { fromUnitCode: "bottle", toUnitCode: "ml", factor: 750 },
          { fromUnitCode: "glass", toUnitCode: "ml", factor: 50 },
        ],
        openingStock: { branchId: businessBody.branch.id, quantity: 750 },
      },
    });
    expect(catalogResponse.statusCode).toBe(201);
    const catalogBody = catalogResponse.json<{ item: { id: string } }>();

    const saleResponse = await app.inject({
      method: "POST",
      url: "/v1/sync",
      headers: bearer(owner.accessToken),
      payload: {
        mutations: [{
          clientId: "owner-device",
          clientMutationId: "mobile-sale-001",
          businessId: businessBody.business.id,
          branchId: businessBody.branch.id,
          mutationType: "SALE_CREATE",
          occurredAt: new Date().toISOString(),
          payload: {
            currencyCode: "GHS",
            paymentMethod: "CASH",
            lines: [{ itemId: catalogBody.item.id, quantity: 2, saleUnitCode: "glass" }],
          },
        }],
      },
    });
    expect(saleResponse.statusCode).toBe(200);
    expect(saleResponse.json<{ mutationResults: Array<{ status: string }> }>().mutationResults[0]?.status).toBe("APPLIED");

    const stock = await pool.query<{ available: string }>(
      `SELECT COALESCE(SUM(quantity_delta),0)::text AS available
       FROM inventory_movements
       WHERE business_id=$1 AND branch_id=$2 AND item_id=$3 AND location_type='AVAILABLE'`,
      [businessBody.business.id, businessBody.branch.id, catalogBody.item.id],
    );
    expect(Number(stock.rows[0]?.available)).toBe(650);

    const me = await app.inject({ method: "GET", url: "/v1/me", headers: bearer(owner.accessToken) });
    expect(me.statusCode).toBe(200);
    const meBody = me.json<{ client: { platform: string; appVersion: string }; memberships: Array<{ businessId: string; role: string }> }>();
    expect(meBody.client).toEqual({ platform: "WEB", deviceKey: "owner-device", appVersion: "test-1.0.0" });
    expect(meBody.memberships).toContainEqual(expect.objectContaining({ businessId: businessBody.business.id, role: "OWNER" }));
  });

  it("rejects a tracked sell unit that cannot convert to the stock unit", async () => {
    const owner = await register("hardware@tradeos.test", "hardware-device");
    const created = await createBusiness(owner.accessToken, "Hardware Test", "RETAIL_HARDWARE");

    const response = await app.inject({
      method: "POST",
      url: "/v1/catalog/items",
      headers: bearer(owner.accessToken),
      payload: {
        businessId: created.businessId,
        name: "Iron Rod",
        kind: "PRODUCT",
        trackStock: true,
        stockUnitCode: "kg",
        units: [
          { code: "kg", label: "Kilogram", canStock: true, canPurchase: true },
          { code: "piece", label: "Piece", canSell: true, defaultSalePriceMinor: 9500 },
        ],
        conversions: [],
      },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json<{ error: string }>().error).toBe("CONVERSION_PATH_REQUIRED");
  });

  it("rejects contradictory direct and indirect catalog conversions before creating an item", async () => {
    const owner = await register("conversion-cycle@tradeos.test", "conversion-cycle-device");
    const created = await createBusiness(owner.accessToken, "Measured Units Test", "DRINKING_SPOT");
    const payload = {
      businessId: created.businessId, name: "Measured beverage", kind: "PRODUCT", trackStock: true, stockUnitCode: "bottle",
      units: [
        { code: "crate", label: "Crate", canPurchase: true },
        { code: "bottle", label: "Bottle", canStock: true, canSell: true, defaultSalePriceMinor: 1500 },
        { code: "glass", label: "Glass", canSell: true, defaultSalePriceMinor: 400 },
      ],
      conversions: [
        { fromUnitCode: "crate", toUnitCode: "bottle", factor: 24 },
        { fromUnitCode: "bottle", toUnitCode: "glass", factor: 5 },
        { fromUnitCode: "crate", toUnitCode: "glass", factor: 100 },
      ],
    };
    const rejected = await app.inject({ method: "POST", url: "/v1/catalog/items", headers: bearer(owner.accessToken), payload });
    expect(rejected.statusCode, rejected.body).toBe(400);
    expect(rejected.json<{ error: string }>().error).toBe("CONVERSION_GRAPH_INVALID");
    expect(Number((await pool.query("SELECT count(*) AS n FROM catalog_items WHERE business_id=$1", [created.businessId])).rows[0]?.n)).toBe(0);
    const corrected = { ...payload, conversions: [...payload.conversions.slice(0, 2), { fromUnitCode: "crate", toUnitCode: "glass", factor: 120 }] };
    const accepted = await app.inject({ method: "POST", url: "/v1/catalog/items", headers: bearer(owner.accessToken), payload: corrected });
    expect(accepted.statusCode, accepted.body).toBe(201);
  });

  it("prevents another tenant user from reading or syncing against the owner's business", async () => {
    const owner = await register("tenant-owner@tradeos.test", "owner-tenant-device");
    const outsider = await register("outsider@tradeos.test", "outsider-device");
    const created = await createBusiness(owner.accessToken, "Tenant A", "FOOD");

    const catalogRead = await app.inject({
      method: "GET",
      url: `/v1/catalog/items?businessId=${created.businessId}`,
      headers: bearer(outsider.accessToken),
    });
    expect(catalogRead.statusCode).toBe(403);

    const sync = await app.inject({
      method: "POST",
      url: "/v1/sync",
      headers: bearer(outsider.accessToken),
      payload: {
        mutations: [{
          clientId: "outsider-device",
          clientMutationId: "cross-tenant-sale",
          businessId: created.businessId,
          branchId: created.branchId,
          mutationType: "SALE_CREATE",
          occurredAt: new Date().toISOString(),
          payload: { lines: [] },
        }],
      },
    });
    expect(sync.statusCode).toBe(403);
    expect(sync.json<{ error: string }>().error).toBe("BUSINESS_ACCESS_DENIED");
  });

  it("normalizes stale sync client ids to the authenticated device before creating a supplier", async () => {
    const owner = await register("device-owner@tradeos.test", "known-device");
    const created = await createBusiness(owner.accessToken, "Device Test", "SERVICES");

    const response = await app.inject({
      method: "POST",
      url: "/v1/sync",
      headers: bearer(owner.accessToken),
      payload: {
        mutations: [{
          clientId: "stale-browser-device",
          clientMutationId: "stale-device-supplier",
          businessId: created.businessId,
          mutationType: "SUPPLIER_CREATE",
          occurredAt: new Date().toISOString(),
          payload: { name: "Recovered Supplier" },
        }],
      },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json<{ mutationResults: Array<{ status: string }> }>().mutationResults[0]?.status).toBe("APPLIED");
    const stored = await pool.query<{ client_id: string }>(
      "SELECT client_id FROM sync_mutations WHERE business_id=$1 AND client_mutation_id=$2",
      [created.businessId, "stale-device-supplier"],
    );
    expect(stored.rows[0]?.client_id).toBe("known-device");
  });

  it("uses the authenticated staff actor for sales and returns and exposes real sale history", async () => {
    const owner = await register("actor-owner@tradeos.test", "actor-device");
    const businessResponse = await app.inject({
      method: "POST",
      url: "/v1/onboarding/business",
      headers: bearer(owner.accessToken),
      payload: { name: "Actor Test Services", businessType: "SERVICES", branchName: "Main" },
    });
    expect(businessResponse.statusCode).toBe(201);
    const created = businessResponse.json<{
      business: { id: string };
      branch: { id: string };
      owner: { staffId: string };
    }>();

    const catalogResponse = await app.inject({
      method: "POST",
      url: "/v1/catalog/items",
      headers: bearer(owner.accessToken),
      payload: {
        businessId: created.business.id,
        name: "Consultation",
        kind: "SERVICE",
        units: [{ code: "service", label: "Service", canSell: true, defaultSalePriceMinor: 5000 }],
      },
    });
    expect(catalogResponse.statusCode).toBe(201);
    const serviceId = catalogResponse.json<{ item: { id: string } }>().item.id;
    const spoofedStaffId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

    const saleResponse = await app.inject({
      method: "POST",
      url: "/v1/sync",
      headers: bearer(owner.accessToken),
      payload: {
        mutations: [{
          clientId: "actor-device",
          clientMutationId: "actor-sale-001",
          businessId: created.business.id,
          branchId: created.branch.id,
          mutationType: "SALE_CREATE",
          occurredAt: new Date().toISOString(),
          payload: {
            currencyCode: "GHS",
            cashierStaffId: spoofedStaffId,
            paymentMethod: "CASH",
            lines: [{ itemId: serviceId, quantity: 1, saleUnitCode: "service" }],
          },
        }],
      },
    });
    expect(saleResponse.statusCode).toBe(200);
    expect(saleResponse.json<{ mutationResults: Array<{ status: string }> }>().mutationResults[0]?.status).toBe("APPLIED");

    const saleRow = await pool.query<{ id: string; cashier_staff_id: string | null }>(
      `SELECT id,cashier_staff_id FROM sales WHERE business_id=$1 AND client_mutation_id='actor-sale-001'`,
      [created.business.id],
    );
    expect(saleRow.rows[0]?.cashier_staff_id).toBe(created.owner.staffId);

    const listResponse = await app.inject({
      method: "GET",
      url: `/v1/sales?businessId=${created.business.id}&branchId=${created.branch.id}`,
      headers: bearer(owner.accessToken),
    });
    expect(listResponse.statusCode).toBe(200);
    const listed = listResponse.json<{ sales: Array<{ id: string; cashierName: string | null }> }>().sales;
    expect(listed).toContainEqual(expect.objectContaining({ id: saleRow.rows[0]!.id, cashierName: "Test Owner" }));

    const detailResponse = await app.inject({
      method: "GET",
      url: `/v1/sales/${saleRow.rows[0]!.id}?businessId=${created.business.id}`,
      headers: bearer(owner.accessToken),
    });
    expect(detailResponse.statusCode).toBe(200);
    const detail = detailResponse.json<{ sale: { lines: Array<{ id: string; quantityReturnable: number }> } }>().sale;
    expect(detail.lines[0]?.quantityReturnable).toBe(1);

    const returnResponse = await app.inject({
      method: "POST",
      url: "/v1/sync",
      headers: bearer(owner.accessToken),
      payload: {
        mutations: [{
          clientId: "actor-device",
          clientMutationId: "actor-return-001",
          businessId: created.business.id,
          branchId: created.branch.id,
          mutationType: "RETURN_CREATE",
          occurredAt: new Date().toISOString(),
          payload: {
            originalSaleId: saleRow.rows[0]!.id,
            initiatedByStaffId: spoofedStaffId,
            approvedByStaffId: spoofedStaffId,
            reason: "Service complaint",
            refundMethod: "ORIGINAL_METHOD",
            lines: [{ saleLineId: detail.lines[0]!.id, quantity: 1, disposition: "NOT_APPLICABLE" }],
          },
        }],
      },
    });
    expect(returnResponse.statusCode).toBe(200);
    expect(returnResponse.json<{ mutationResults: Array<{ status: string }> }>().mutationResults[0]?.status).toBe("APPLIED");

    const returnCase = await pool.query<{ initiated_by_staff_id: string | null; approved_by_staff_id: string | null }>(
      `SELECT initiated_by_staff_id,approved_by_staff_id FROM return_cases
       WHERE business_id=$1 AND client_mutation_id='actor-return-001'`,
      [created.business.id],
    );
    expect(returnCase.rows[0]).toMatchObject({
      initiated_by_staff_id: created.owner.staffId,
      approved_by_staff_id: created.owner.staffId,
    });
  });

  it("rotates refresh tokens and revokes the previous access session", async () => {
    const owner = await register("refresh@tradeos.test", "refresh-device");

    const refresh = await app.inject({
      method: "POST",
      url: "/v1/auth/refresh",
      payload: { refreshToken: owner.refreshToken },
    });
    expect(refresh.statusCode).toBe(200);
    const refreshed = refresh.json<{ session: { accessToken: string; refreshToken: string } }>().session;
    expect(refreshed.accessToken).not.toBe(owner.accessToken);
    expect(refreshed.refreshToken).not.toBe(owner.refreshToken);

    const oldMe = await app.inject({ method: "GET", url: "/v1/me", headers: bearer(owner.accessToken) });
    expect(oldMe.statusCode).toBe(401);

    const newMe = await app.inject({ method: "GET", url: "/v1/me", headers: bearer(refreshed.accessToken) });
    expect(newMe.statusCode).toBe(200);
  });

  it("persists multi-currency onboarding locale data and rejects unsupported values", async () => {
    const owner = await register("multicurrency@tradeos.test", "multicurrency-device");
    const headers = bearer(owner.accessToken);
    const scenarios = [
      ["GH", "GHS", "Africa/Accra", "Ghana UAT"],
      ["NG", "NGN", "Africa/Lagos", "Nigeria UAT"],
      ["KE", "KES", "Africa/Nairobi", "Kenya UAT"],
      ["SN", "XOF", "Africa/Dakar", "Senegal UAT"],
      ["TN", "TND", "Africa/Tunis", "Tunisia UAT"],
      ["DE", "EUR", "Europe/Berlin", "Germany UAT"],
      ["GB", "GBP", "Europe/London", "UK UAT"],
      ["US", "USD", "America/New_York", "USA UAT"],
    ] as const;

    for (const [countryCode, currencyCode, timezone, name] of scenarios) {
      const created = await app.inject({
        method: "POST",
        url: "/v1/onboarding/business",
        headers,
        payload: { name, branchName: "Main", businessType: "RETAIL_HARDWARE", countryCode, currencyCode, timezone },
      });
      expect(created.statusCode, created.body).toBe(201);
      const createdBody = created.json<{ business: { id: string; countryCode: string; currencyCode: string; timezone: string } }>();
      expect(createdBody.business).toEqual(expect.objectContaining({ countryCode, currencyCode, timezone }));

      const context = await app.inject({ method: "GET", url: `/v1/businesses/${createdBody.business.id}/context`, headers });
      expect(context.statusCode, context.body).toBe(200);
      const contextBody = context.json<{ business: { countryCode: string; currencyCode: string; timezone: string }; branches: Array<{ timezone: string }> }>();
      expect(contextBody.business).toEqual(expect.objectContaining({ countryCode, currencyCode, timezone }));
      expect(contextBody.branches[0]?.timezone).toBe(timezone);

      const persisted = await pool.query<{ country_code: string; currency_code: string; timezone: string; branch_timezone: string }>(
        `SELECT b.country_code,b.currency_code,b.timezone,br.timezone AS branch_timezone
         FROM businesses b JOIN branches br ON br.business_id=b.id AND br.code='MAIN'
         WHERE b.id=$1`,
        [createdBody.business.id],
      );
      expect(persisted.rows[0]).toEqual({ country_code: countryCode, currency_code: currencyCode, timezone, branch_timezone: timezone });
    }

    const defaults = await app.inject({
      method: "POST",
      url: "/v1/onboarding/business",
      headers,
      payload: { name: "Kenya Defaults", branchName: "Main", businessType: "RETAIL_HARDWARE", countryCode: "KE" },
    });
    expect(defaults.statusCode, defaults.body).toBe(201);
    expect(defaults.json().business).toEqual(expect.objectContaining({ countryCode: "KE", currencyCode: "KES", timezone: "Africa/Nairobi" }));

    const override = await app.inject({
      method: "POST",
      url: "/v1/onboarding/business",
      headers,
      payload: { name: "Cross-border UAT", branchName: "Main", businessType: "DISTRIBUTION", countryCode: "GH", currencyCode: "XOF", timezone: "Africa/Dakar" },
    });
    expect(override.statusCode, override.body).toBe(201);
    expect(override.json().business).toEqual(expect.objectContaining({ countryCode: "GH", currencyCode: "XOF", timezone: "Africa/Dakar" }));

    for (const [payload, expectedCode] of [
      [{ countryCode: "XX", currencyCode: "GHS", timezone: "Africa/Accra" }, "UNSUPPORTED_COUNTRY"],
      [{ countryCode: "GH", currencyCode: "ZZZ", timezone: "Africa/Accra" }, "UNSUPPORTED_CURRENCY"],
      [{ countryCode: "GH", currencyCode: "GHS", timezone: "Mars/Olympus" }, "UNSUPPORTED_TIMEZONE"],
    ] as const) {
      const response = await app.inject({
        method: "POST",
        url: "/v1/onboarding/business",
        headers,
        payload: { name: "Invalid Locale", branchName: "Main", businessType: "OTHER", ...payload },
      });
      expect(response.statusCode, response.body).toBe(400);
      expect(response.json().error).toBe(expectedCode);
    }
  });

});

async function register(email: string, deviceKey: string): Promise<{ accessToken: string; refreshToken: string }> {
  const response = await app.inject({
    method: "POST",
    url: "/v1/auth/register",
    payload: {
      displayName: "Test Owner",
      email,
      password: "TradeOS-Test-1234",
      platform: "WEB",
      deviceKey,
      appVersion: "test-1.0.0",
    },
  });
  expect(response.statusCode).toBe(201);
  return response.json<{ session: { accessToken: string; refreshToken: string } }>().session;
}

async function createBusiness(accessToken: string, name: string, businessType: string): Promise<{ businessId: string; branchId: string }> {
  const response = await app.inject({
    method: "POST",
    url: "/v1/onboarding/business",
    headers: bearer(accessToken),
    payload: { name, businessType },
  });
  expect(response.statusCode).toBe(201);
  const body = response.json<{ business: { id: string }; branch: { id: string } }>();
  return { businessId: body.business.id, branchId: body.branch.id };
}

function bearer(accessToken: string): { authorization: string } {
  return { authorization: `Bearer ${accessToken}` };
}
