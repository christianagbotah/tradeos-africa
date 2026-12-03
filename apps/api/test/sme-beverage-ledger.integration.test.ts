import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { buildApp } from "../src/app.js";
import { createPool } from "../src/db.js";

// Deliberately confined to the disposable hosted CI database.
// No cleanup against a merchant database, and no external payment provider.
const databaseUrl = process.env.DATABASE_URL ?? "postgresql://tradeos:tradeos@127.0.0.1:5432/tradeos_ci";
const db = new URL(databaseUrl);
if (!["127.0.0.1", "localhost"].includes(db.hostname) || db.pathname !== "/tradeos_ci") {
  throw new Error("SME beverage acceptance requires the disposable local tradeos_ci database");
}
process.env.DATABASE_URL = databaseUrl;
const pool = createPool(), app = buildApp(pool);
beforeAll(async () => { await app.ready(); });
afterAll(async () => { await app.close(); await pool.end(); });

describe("SME beverage counter: measured bulk units and accounting", () => {
  it("reconciles crate purchasing, measured servings, cash returns and offline replay", async () => {
    const fixture = randomUUID();
    const deviceKey = "beverage-" + fixture;
    const registration = await app.inject({ method: "POST", url: "/v1/auth/register", payload: {
      displayName: "Synthetic Beverage Owner", email: fixture + "@tradeos.test", password: "TradeOS-Test-1234",
      platform: "WEB", deviceKey, appVersion: "test",
    } });
    expect(registration.statusCode).toBe(201);
    const headers = { authorization: "Bearer " + registration.json().session.accessToken };
    const post = async (url: string, payload: unknown) => {
      const response = await app.inject({ method: "POST", url, headers, payload });
      expect(response.statusCode, response.body).toBe(201);
      return response.json();
    };
    const onboard = await post("/v1/onboarding/business", {
      name: "Synthetic beverage counter", businessType: "FOOD", branchName: "Main", currencyCode: "GHS",
    });
    const businessId = onboard.business.id as string, branchId = onboard.branch.id as string;
    const itemId = (await post("/v1/catalog/items", {
      businessId, name: "Measured beverage", sku: "BEVERAGE-01", kind: "PRODUCT", trackStock: true,
      stockUnitCode: "bottle",
      units: [
        { code: "crate", label: "Crate", canPurchase: true },
        { code: "bottle", label: "Bottle", canStock: true, canSell: true, defaultSalePriceMinor: 1500 },
        { code: "glass", label: "Glass", canSell: true, defaultSalePriceMinor: 400 },
        { code: "shot", label: "Shot", canSell: true, defaultSalePriceMinor: 150 },
      ],
      conversions: [
        { fromUnitCode: "crate", toUnitCode: "bottle", factor: 24 },
        { fromUnitCode: "bottle", toUnitCode: "glass", factor: 5 },
        { fromUnitCode: "bottle", toUnitCode: "shot", factor: 20 },
      ],
    })).item.id as string;
    const supplierId = (await post("/v1/suppliers", {
      businessId, name: "Synthetic beverage supplier",
    })).supplier.id;
    const make = (clientMutationId: string, mutationType: string, payload: unknown) => ({
      clientId: deviceKey, clientMutationId, businessId, branchId, mutationType,
      occurredAt: "2026-12-03T12:00:00Z", payload,
    });
    const sync = async (mutation: ReturnType<typeof make>) => {
      const response = await app.inject({ method: "POST", url: "/v1/sync", headers, payload: { mutations: [mutation] } });
      expect(response.statusCode, response.body).toBe(200);
      return response.json().mutationResults[0];
    };
    const balance = async () => {
      const result = await pool.query<{ quantity: string; value_minor: string }>(
        "SELECT quantity,value_minor FROM inventory_valuations WHERE business_id=$1 AND branch_id=$2 AND item_id=$3 AND location_type='AVAILABLE'",
        [businessId, branchId, itemId],
      );
      expect(result.rows).toHaveLength(1);
      return [Number(result.rows[0]!.quantity), Number(result.rows[0]!.value_minor)];
    };
    const purchase = make("beverage-opening", "PURCHASE_RECEIVE_CREATE", {
      supplierId, settlementMethod: "SUPPLIER_CREDIT",
      lines: [{ itemId, purchaseUnitCode: "crate", quantity: 2, unitCostMinor: 24000 }],
    });
    const purchased = await sync(purchase);
    expect(purchased.status, JSON.stringify(purchased)).toBe("APPLIED");
    expect((await sync(purchase)).result).toEqual(purchased.result);
    expect(await balance()).toEqual([48, 48000]);

    const sale = make("beverage-sale", "SALE_CREATE", {
      currencyCode: "GHS", paymentMethod: "CASH", lines: [
        { itemId, saleUnitCode: "glass", quantity: 3, expectedUnitPriceMinor: 400 },
        { itemId, saleUnitCode: "shot", quantity: 6, expectedUnitPriceMinor: 150 },
        { itemId, saleUnitCode: "bottle", quantity: 1, expectedUnitPriceMinor: 1500 },
      ],
    });
    const sold = await sync(sale);
    expect(sold).toMatchObject({ status: "APPLIED", result: { totalMinor: 3600, status: "COMPLETED" } });
    expect((await sync(sale)).result).toEqual(sold.result);
    expect(await balance()).toEqual([46.1, 46100]);
    const lines = (await pool.query<{ id: string; sale_unit_code: string; line_cost_minor: string }>(
      "SELECT id,sale_unit_code,line_cost_minor FROM sale_lines WHERE sale_id=$1 AND business_id=$2",
      [sold.result.saleId, businessId],
    )).rows;
    expect(lines).toHaveLength(3);
    expect(lines.reduce((sum, line) => sum + Number(line.line_cost_minor), 0)).toBe(1900);
    const line = (unit: string) => lines.find(l => l.sale_unit_code === unit)!;
    // Unserved portions are reversible; served or damaged goods need their own disposition.
    const returned = make("beverage-return", "RETURN_CREATE", {
      originalSaleId: sold.result.saleId, reason: "Synthetic unserved portions",
      refundMethod: "ORIGINAL_METHOD", lines: [
        { saleLineId: line("glass").id, quantity: 1, disposition: "RESTOCK" },
        { saleLineId: line("shot").id, quantity: 2, disposition: "RESTOCK" },
      ],
    });
    const firstReturn = await sync(returned);
    expect(firstReturn.status, JSON.stringify(firstReturn)).toBe("APPLIED");
    expect((await sync(returned)).result).toEqual(firstReturn.result);
    expect(await balance()).toEqual([46.4, 46400]);
    const insufficient = await sync(make("beverage-insufficient", "SALE_CREATE", {
      paymentMethod: "CASH", lines: [{ itemId, saleUnitCode: "glass", quantity: 1000 }],
    }));
    expect(insufficient).toMatchObject({ status: "REJECTED", errorCode: "INSUFFICIENT_STOCK" });
    expect(await balance()).toEqual([46.4, 46400]);
    const ledger = (await pool.query(`SELECT
      (SELECT count(*)::int FROM sales WHERE business_id=$1) AS sales,
      (SELECT count(*)::int FROM purchases WHERE business_id=$1) AS purchases,
      (SELECT count(*)::int FROM return_cases WHERE business_id=$1) AS returns,
      (SELECT COALESCE(sum(line_cost_minor),0)::int FROM sale_lines WHERE business_id=$1) AS cogs,
      (SELECT COALESCE(sum(cogs_reversal_minor),0)::int FROM return_cases WHERE business_id=$1) AS reversal,
      (SELECT COALESCE(sum(amount_delta_minor),0)::int FROM cashbook_entries WHERE business_id=$1 AND entry_type IN ('SALE_RECEIPT','SALE_REFUND')) AS net_cash,
      (SELECT COALESCE(sum(amount_minor),0)::int FROM refund_transactions WHERE business_id=$1 AND status='SUCCEEDED') AS refund,
      (SELECT count(*)::int FROM sync_mutations WHERE business_id=$1 AND status='RECEIVED') AS pending`, [businessId])).rows[0];
    expect(ledger).toEqual({ sales: 1, purchases: 1, returns: 1, cogs: 1900, reversal: 300, net_cash: 2900, refund: 700, pending: 0 });
  }, 30000);
});
