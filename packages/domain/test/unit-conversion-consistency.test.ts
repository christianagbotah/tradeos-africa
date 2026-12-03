import { test } from "vitest";
import assert from "node:assert/strict";
import { UnitConverter, UnitConversionError } from "../src/units.js";

test("rejects a direct conversion that contradicts a measured indirect path", () => {
  const rules = [
    { from: "crate", to: "bottle", factor: 24 },
    { from: "bottle", to: "glass", factor: 5 },
    { from: "crate", to: "glass", factor: 100 },
  ];
  assert.throws(() => new UnitConverter(rules), UnitConversionError);
  assert.throws(() => new UnitConverter([...rules].reverse()), UnitConversionError);
});

test("accepts equivalent direct and reciprocal rules", () => {
  const converter = new UnitConverter([
    { from: "crate", to: "bottle", factor: 24 },
    { from: "bottle", to: "glass", factor: 5 },
    { from: "crate", to: "glass", factor: 120 },
    { from: "glass", to: "crate", factor: 1 / 120 },
  ]);
  assert.equal(converter.convert(2, "crate", "glass"), 240);
  assert.equal(converter.convert(120, "glass", "crate"), 1);
});

test("rejects conflicting repeated or reciprocal rules without changing the graph", () => {
  const converter = new UnitConverter([{ from: "box", to: "lb", factor: 50 }]);
  assert.throws(() => converter.addRule({ from: "box", to: "lb", factor: 40 }), UnitConversionError);
  assert.throws(() => converter.addRule({ from: "lb", to: "box", factor: 0.04 }), UnitConversionError);
  assert.equal(converter.convert(0.5, "box", "lb"), 25);
});

test("allows unrelated product units without assuming a conversion path", () => {
  const converter = new UnitConverter([
    { from: "box", to: "lb", factor: 50 },
    { from: "coil", to: "yard", factor: 100 },
  ]);
  assert.equal(converter.convert(0.125, "coil", "yard"), 12.5);
  assert.throws(() => converter.convert(1, "box", "yard"), UnitConversionError);
});
