import { test } from "vitest";
import assert from "node:assert/strict";
import { UnitConverter, UnitConversionError } from "../src/units.js";

test("uses measured product-specific crate, bottle, glass and shot conversions", () => {
  const drinks = new UnitConverter([
    { from: "crate", to: "bottle", factor: 24 },
    { from: "bottle", to: "glass", factor: 5 },
    { from: "bottle", to: "shot", factor: 20 },
  ]);
  assert.equal(drinks.convert(2, "crate", "glass"), 240);
  assert.equal(drinks.convert(0.5, "bottle", "shot"), 10);
  assert.equal(drinks.convert(10, "glass", "bottle"), 2);
});
test("keeps hardware conversions product-specific", () => {
  const nails = new UnitConverter([{ from: "box", to: "pound", factor: 50 }]);
  const paper = new UnitConverter([{ from: "coil", to: "yard", factor: 100 }]);
  assert.equal(nails.convert(0.25, "box", "pound"), 12.5);
  assert.equal(paper.convert(0.125, "coil", "yard"), 12.5);
  assert.throws(() => nails.convert(1, "box", "yard"), UnitConversionError);
});
test("rejects unrepresentable inverse, chained and final quantities", () => {
  assert.throws(() => new UnitConverter([{ from: "a", to: "b", factor: Number.MIN_VALUE }]), UnitConversionError);
  const high = new UnitConverter([{ from: "a", to: "b", factor: 1e200 }, { from: "b", to: "c", factor: 1e200 }]);
  assert.throws(() => high.convert(1, "a", "c"), UnitConversionError);
  assert.throws(() => high.convert(1, "c", "a"), UnitConversionError);
  assert.throws(() => high.convert(1e200, "a", "b"), UnitConversionError);
  assert.throws(() => high.convert(1e-200, "b", "a"), UnitConversionError);
  assert.equal(high.convert(0, "a", "b"), 0);
});
test("rejects nonidentity self-conversions and empty unit identifiers", () => {
  assert.throws(() => new UnitConverter([{ from: "box", to: "box", factor: 2 }]), UnitConversionError);
  const identity = new UnitConverter([{ from: "box", to: "box", factor: 1 }]);
  assert.equal(identity.convert(2, "box", "box"), 2);
  assert.throws(() => identity.convert(1, "", ""), UnitConversionError);
});
