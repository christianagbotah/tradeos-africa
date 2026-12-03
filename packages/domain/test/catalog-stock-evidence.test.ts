import { test } from "vitest";
import assert from "node:assert/strict";
import { verifiedSellableStock } from "@tradeos/contracts";

const physical = { stockUnitCode: "bottle", available: 48 };
test("distinguishes physical availability from reserved stock", () => {
  assert.equal(verifiedSellableStock(physical, "bottle"), 48);
  assert.equal(verifiedSellableStock({ ...physical, reservedForPickup: 24, sellableAvailable: 24 }, "bottle"), 24);
  assert.equal(verifiedSellableStock({ ...physical, reservedForPickup: 48, sellableAvailable: 0 }, "bottle"), 0);
});
test("fails closed for incomplete, contradictory or wrong-unit stock evidence", () => {
  for (const row of [{ ...physical, reservedForPickup: 24 }, { ...physical, sellableAvailable: 48 },
    { ...physical, reservedForPickup: 48, sellableAvailable: 48 }, { ...physical, available: NaN },
    { ...physical, availabilityVerified: false }, { ...physical, reservedForPickup: -1, sellableAvailable: 49 }]) {
    assert.equal(verifiedSellableStock(row, "bottle"), null);
  }
  assert.equal(verifiedSellableStock(physical, "crate"), null);
  assert.equal(verifiedSellableStock(undefined, "bottle"), null);
});
