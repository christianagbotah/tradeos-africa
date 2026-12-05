import { test } from "vitest";
import assert from "node:assert/strict";
import { money } from "../src/money.js";
import { planSaleReturn, SaleReturnError, type SaleLineSnapshot } from "../src/returns.js";
import { remainingSaleQuantity } from "@tradeos/contracts";

const line: SaleLineSnapshot = {
  id: "fractional", kind: "PRODUCT", quantitySold: 0.3,
  quantityPreviouslyReturned: 0.2, unitNet: money("GHS", 1000),
  unitTax: money("GHS", 100), unitCost: money("GHS", 600),
  lineCost: money("GHS", 180), stockUnitId: "unit",
};
function plan(quantity: number, input = line) {
  return planSaleReturn([input], {
    idempotencyKey: "synthetic-return", reason: "Test return", refundMethod: "CASH",
    lines: [{ saleLineId: input.id, quantity, disposition: "RESTOCK" }],
  });
}
test("uses decimal units for the last fraction of a return", () => {
  assert.equal(remainingSaleQuantity(0.3, 0.2), 0.1);
  const result = plan(0.1);
  assert.equal(result.lines[0]?.quantity, 0.1);
  assert.equal(result.refundTotal.minor, 110);
  assert.equal(result.cogsReversalTotal.minor, 60);
});
test("rejects overreturns, subscale quantities and invalid sold evidence", () => {
  for (const quantity of [0.10000001, 0.000000001, NaN, Infinity, 0]) {
    assert.throws(() => plan(quantity), SaleReturnError);
  }
  for (const bad of [{ quantitySold: NaN }, { quantityPreviouslyReturned: -1 },
    { quantityPreviouslyReturned: 0.4 }, { quantitySold: 0.300000001 }]) {
    assert.throws(() => plan(0.1, { ...line, ...bad }), SaleReturnError);
  }
});
