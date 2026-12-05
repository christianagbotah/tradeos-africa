import { test } from "vitest";
import assert from "node:assert/strict";
import { money } from "../src/money.js";
import { planSaleReturn, SaleReturnError, type SaleLineSnapshot } from "../src/returns.js";

const line: SaleLineSnapshot = {
  id: "fractional", kind: "PRODUCT", quantitySold: 0.3, quantityPreviouslyReturned: 0.2,
  unitNet: money("GHS", 5), unitTax: money("GHS", 5), unitCost: money("GHS", 10),
  lineCost: money("GHS", 3), stockUnitId: "unit",
  returnAmountBasis: { netMinor: 2, taxMinor: 2, netReversedMinor: 1, taxReversedMinor: 1 },
};
const plan = (input: SaleLineSnapshot) => planSaleReturn([input], {
  idempotencyKey: "return-rounding", reason: "Synthetic measured return", refundMethod: "CASH",
  lines: [{ saleLineId: input.id, quantity: 0.1, disposition: "RESTOCK" }],
});
test("final fraction reverses only the remaining original net and tax", () => {
  const result = plan(line);
  assert.equal(result.refundTotal.minor, 2);
  assert.equal(result.cogsReversalTotal.minor, 1);
});
test("previous rounding cannot produce an excess refund on a final fraction", () => {
  const result = plan({...line, returnAmountBasis: {...line.returnAmountBasis!, netReversedMinor: 2, taxReversedMinor: 2}});
  assert.equal(result.refundTotal.minor, 0);
});
test("fails closed for irreconcilable historical financial evidence", () => {
  assert.throws(() => plan({...line, returnAmountBasis: {...line.returnAmountBasis!, netReversedMinor: 3}}), SaleReturnError);
});
