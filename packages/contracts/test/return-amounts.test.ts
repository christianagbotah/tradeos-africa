import { test } from "vitest";
import assert from "node:assert/strict";
import { cumulativeReturnMinor, returnLineAmounts } from "../src/return-amounts.js";

test("successive fractional returns conserve the recorded net and tax", () => {
  let net = 0, tax = 0;
  for (const returned of [0, 0.1, 0.2]) {
    const value = returnLineAmounts({
      quantity: 0.3, quantityReturned: returned, unitNetMinor: 5, unitTaxMinor: 5,
      returnAmountBasis: { netMinor: 2, taxMinor: 2, netReversedMinor: net, taxReversedMinor: tax },
    }, 0.1)!;
    net += value.netMinor;
    tax += value.taxMinor;
  }
  assert.equal(net, 2);
  assert.equal(tax, 2);
});
test("uses actual historical reversals rather than reconstructed prior amounts", () => {
  assert.equal(cumulativeReturnMinor(3, 2, 3, 1, 1), 0);
  assert.equal(cumulativeReturnMinor(3, 2, 3, 2, 1), 1);
  assert.equal(cumulativeReturnMinor(3, 0, 3, 2, 0), 0);
  assert.equal(cumulativeReturnMinor(3, 0, 3, 2, 1), 3);
});
test("rejects inconsistent amounts, precision, unsafe totals and overreturns", () => {
  assert.equal(cumulativeReturnMinor(3, 4, 3, 1, 1), null);
  assert.equal(cumulativeReturnMinor(3, 1, 3, 2, 1.00000001), null);
  assert.equal(cumulativeReturnMinor(3, 1, 3, 2, 0.000000001), null);
  assert.equal(cumulativeReturnMinor(3, NaN, 3, 2, 1), null);
  assert.equal(cumulativeReturnMinor(3, 0, 0, 0, 0), null);
  assert.equal(returnLineAmounts({quantity: 1, unitNetMinor: Number.MAX_SAFE_INTEGER, unitTaxMinor: 1}, 1), null);
});
test("keeps legacy server rounding and rejects incomplete evidence", () => {
  assert.deepEqual(returnLineAmounts({quantity: 0.3, unitNetMinor: 5, unitTaxMinor: 5}, 0.1),
    {netMinor: 1, taxMinor: 1, refundMinor: 2});
  assert.equal(returnLineAmounts({quantity: 0.3, unitNetMinor: 5}, 0.1), null);
});
