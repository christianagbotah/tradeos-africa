import { test } from "vitest";
import assert from "node:assert/strict";
import { returnable, buildReversal } from "./sale-reversal";
import type { MobileSaleDetail } from "./api-client";

const sale = {
  id: "s", businessId: "b", branchId: "br", status: "PARTIALLY_REFUNDED",
  customer: null, lines: [{ id: "l", itemKind: "PRODUCT", quantity: 0.3,
    quantityReturned: 0.2, quantityReturnable: 0.3 - 0.2 }],
} as MobileSaleDetail;
test("supports a precise final fraction even on the older server projection", () => {
  assert.equal(returnable(sale.lines[0]!), 0.1);
  assert.equal(buildReversal(sale, "Test", "CASH",
    [{ saleLineId: "l", quantity: 0.1, disposition: "RESTOCK" }], [], [], false).type, "RETURN_CREATE");
});
test("honors a stricter server limit and fails closed on malformed limits", () => {
  const line = sale.lines[0]!;
  assert.equal(returnable({ ...line, quantityReturnable: 0.05 }), 0.05);
  assert.equal(returnable({ ...line, quantityReturnable: 0.5 }), 0.1);
  for (const limit of [NaN, -1, 0.050000001]) {
    assert.equal(returnable({ ...line, quantityReturnable: limit }), 0);
  }
  assert.throws(() => buildReversal(sale, "Test", "CASH",
    [{ saleLineId: "l", quantity: 0.10000001, disposition: "RESTOCK" }], [], [], false));
});
