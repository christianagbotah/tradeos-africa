import { test } from "vitest";
import assert from "node:assert/strict";
import { lastKnownSellableStock } from "@tradeos/contracts";

const stock = { stockUnitCode: "bottle", available: 24 };
test("preserves verified legacy stock, and subtracts reserved pickup stock", () => {
  assert.equal(lastKnownSellableStock(stock, "bottle"), 24);
  assert.equal(lastKnownSellableStock({ ...stock, reservedForPickup: 20, sellableAvailable: 4 }, "bottle"), 4);
  assert.equal(lastKnownSellableStock({ ...stock, reservedForPickup: 24, sellableAvailable: 0 }, "bottle"), 0);
});
test("never treats inconsistent pickup evidence as unreserved stock", () => {
  for (const row of [
    { ...stock, reservedForPickup: 20 },
    { ...stock, sellableAvailable: 4 },
    { ...stock, reservedForPickup: 24, sellableAvailable: 24 },
    { ...stock, reservedForPickup: -1, sellableAvailable: 25 },
    { ...stock, reservedForPickup: NaN, sellableAvailable: 0 },
    { ...stock, available: Infinity },
  ]) assert.equal(lastKnownSellableStock(row, "bottle"), null);
  assert.equal(lastKnownSellableStock(stock, "crate"), null);
  assert.equal(lastKnownSellableStock(undefined, "bottle"), null);
});
