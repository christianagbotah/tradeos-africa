import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { buildApp } from "../src/app.js";
import { createPool } from "../src/db.js";

const url = process.env.DATABASE_URL ?? "postgresql://tradeos:tradeos@127.0.0.1:5432/tradeos_ci";
const db = new URL(url);
if (!["localhost", "127.0.0.1"].includes(db.hostname) || db.pathname !== "/tradeos_ci") {
  throw new Error("Fractional return acceptance requires the disposable CI database");
}
process.env.DATABASE_URL = url;
const pool = createPool(), app = buildApp(pool);
beforeAll(async () => { await app.ready(); });
afterAll(async () => { await app.close(); await pool.end(); });

describe("Successive measured returns", () => {
  it("preserves the original rounded receipt amount, guards stale confirmation and reconciles stock", async () => {
    const fixture = randomUUID(), deviceKey = "return-" + fixture;
    const register = await app.inject({ method: "POST", url: "/v1/auth/register", payload: {
      displayName: "Synthetic Return Owner", email: fixture + "@tradeos.test", password: "TradeOS-Test-1234",
      platform: "WEB", deviceKey, appVersion: "test",
    } });
    expect(register.statusCode).toBe(201);
    const headers = { authorization: "Bearer " + register.json().session.accessToken };
    const post = async (path: string, payload: unknown) => {
      const response = await app.inject({ method: "POST", url: path, headers, payload });
      expect(response.statusCode, response.body).toBe(201);
      return response.json();
    };
    const onboard = await post("/v1/onboarding/business", {
      name: "Synthetic measured goods", businessType: "RETAIL_HARDWARE", branchName: "Main", currencyCode: "GHS",
    });
    const businessId = onboard.business.id as string, branchId = onboard.branch.id as string;
    const itemId = (await post("/v1/catalog/items", {
      businessId, name: "Measured item", kind: "PRODUCT", trackStock: true, stockUnitCode: "kg",
      units: [{ code: "kg", label: "Kilogram", canStock: true, canPurchase: true, canSell: true, defaultSalePriceMinor: 5 }],
    })).item.id as string;
    const supplierId = (await post("/v1/suppliers", { businessId, name: "Synthetic supplier" })).supplier.id;
    const make = (clientMutationId: string, mutationType: string, payload: unknown) => ({
      clientId: deviceKey, clientMutationId, businessId, branchId, mutationType,
      occurredAt: "2026-12-03T12:00:00Z", payload,
    });
    const sync = async (mutation: ReturnType<typeof make>) => {
      const response = await app.inject({ method: "POST", url: "/v1/sync", headers, payload: { mutations: [mutation] } });
      expect(response.statusCode, response.body).toBe(200);
      return response.json().mutationResults[0];
    };
    expect((await sync(make("stock", "PURCHASE_RECEIVE_CREATE", {
      supplierId, settlementMethod: "SUPPLIER_CREDIT", lines: [{ itemId, purchaseUnitCode: "kg", quantity: 1, unitCostMinor: 10 }],
    }))).status).toBe("APPLIED");
    const sale = await sync(make("sale", "SALE_CREATE", {
      currencyCode: "GHS", paymentMethod: "CASH", lines: [{ itemId, saleUnitCode: "kg", quantity: 0.3, expectedUnitPriceMinor: 5 }],
    }));
    expect(sale).toMatchObject({ status: "APPLIED", result: { totalMinor: 2 } });
    const saleId = sale.result.saleId;
    const read = async () => {
      const response = await app.inject({ method: "GET", url: "/v1/sales/" + saleId + "?businessId=" + businessId, headers });
      expect(response.statusCode, response.body).toBe(200);
      return response.json().sale;
    };
    const initial = await read();
    const line = initial.lines[0];
    expect(line.returnAmountBasis).toEqual({ netMinor: 2, taxMinor: 0, netReversedMinor: 0, taxReversedMinor: 0 });
    const request = (id: string, expected: number) => make(id, "RETURN_CREATE", {
      originalSaleId: saleId, reason: "Synthetic measured return", refundMethod: "ORIGINAL_METHOD",
      expectedRefundTotalMinor: expected, lines: [{ saleLineId: line.id, quantity: 0.1, disposition: "RESTOCK" }],
    });
    const first = await sync(request("first", 1));
    expect(first).toMatchObject({ status: "APPLIED", result: { refundTotalMinor: 1 } });
    expect((await read()).lines[0].returnAmountBasis.netReversedMinor).toBe(1);
    expect(await sync(request("stale", 1))).toMatchObject({ status: "REJECTED", errorCode: "REFUND_AMOUNT_CHANGED" });
    const second = await sync(request("second", 0));
    expect(second).toMatchObject({ status: "APPLIED", result: { refundTotalMinor: 0 } });
    expect((await sync(request("second", 0))).result).toEqual(second.result);
    const third = await sync(request("third", 1));
    expect(third).toMatchObject({ status: "APPLIED", result: { refundTotalMinor: 1 } });
    const final = await read();
    expect(final.status).toBe("REFUNDED");
    expect(final.lines[0]).toMatchObject({ quantityReturned: 0.3, quantityReturnable: 0, returnAmountBasis: { netMinor: 2, netReversedMinor: 2 } });
    const ledger = (await pool.query(`SELECT
      (SELECT count(*)::int FROM return_cases WHERE original_sale_id=$1) AS cases,
      (SELECT COALESCE(sum(refund_total_minor),0)::int FROM return_cases WHERE original_sale_id=$1) AS refunds,
      (SELECT COALESCE(sum(amount_delta_minor),0)::int FROM cashbook_entries WHERE business_id=$2 AND entry_type IN ('SALE_RECEIPT','SALE_REFUND')) AS net_cash,
      (SELECT quantity::text FROM inventory_valuations WHERE business_id=$2 AND branch_id=$3 AND item_id=$4 AND location_type='AVAILABLE') AS quantity,
      (SELECT value_minor::int FROM inventory_valuations WHERE business_id=$2 AND branch_id=$3 AND item_id=$4 AND location_type='AVAILABLE') AS value`,
    [saleId, businessId, branchId, itemId])).rows[0];
    expect(ledger).toMatchObject({ cases: 3, refunds: 2, net_cash: 0, value: 10 });
    expect(Number(ledger.quantity)).toBe(1);
  }, 30000);
});
