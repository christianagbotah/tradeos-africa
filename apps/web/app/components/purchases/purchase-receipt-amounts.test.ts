import { test } from "vitest";
import assert from "node:assert/strict";
import { purchaseReceiptLineMinor, purchaseReceiptPreview } from "./purchase-receipt-amounts";

const line = { itemId: "item", purchaseUnitCode: "bottle", quantity: 0.5, unitCostMinor: 101 };

test("rounds each fractional purchase line exactly as the server", () => {
  assert.equal(purchaseReceiptLineMinor(101, 0.5), 51);
  assert.equal(purchaseReceiptLineMinor(5, 0.3), 2);
  assert.equal(purchaseReceiptPreview([line, line], false).totalMinor, 102);
  assert.equal(purchaseReceiptLineMinor(100, 0.00000001), 0);
});
test("rejects invalid quantities, costs and unsafe line or receipt totals", () => {
  for (const quantity of [NaN, Infinity, -1, 0.000000001]) {
    assert.equal(purchaseReceiptLineMinor(100, quantity), null);
  }
  for (const cost of [NaN, Infinity, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(purchaseReceiptLineMinor(cost, 1), null);
  }
  assert.equal(purchaseReceiptLineMinor(Number.MAX_SAFE_INTEGER, 2), null);
  const large = { ...line, quantity: 1, unitCostMinor: Number.MAX_SAFE_INTEGER };
  assert.equal(purchaseReceiptPreview([large, large], false).totalMinor, null);
});
test("ignores blank draft rows and undelivered PO lines without dropping invalid filled lines", () => {
  assert.deepEqual(purchaseReceiptPreview([line, { itemId: "", purchaseUnitCode: "", quantity: 1, unitCostMinor: 0 }], false), { totalMinor: 51, validLineCount: 1 });
  assert.deepEqual(purchaseReceiptPreview([line, { ...line, quantity: 0 }], true), { totalMinor: 51, validLineCount: 1 });
  assert.equal(purchaseReceiptPreview([line, { ...line, purchaseUnitCode: "" }], false).totalMinor, null);
  assert.equal(purchaseReceiptPreview([line, { ...line, quantity: 0 }], false).totalMinor, null);
});
