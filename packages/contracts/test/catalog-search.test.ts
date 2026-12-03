import { test } from "vitest";
import assert from "node:assert/strict";
import { matchesCatalogSearch } from "../src/catalog-search.js";

const product = { name: "Café blend", sku: "CB-058", unitLabel: "Large bag", unitCode: "LARGE" };
test("matches words across name, SKU and selling unit", () => {
  for (const query of ["cafe large", "large blend", "CB058 bag", "cb-058", "  CAFÉ   LARGE  "]) {
    assert.equal(matchesCatalogSearch(product, query), true, query);
  }
});
test("preserves numeric SKU digits and does not guess substitutions", () => {
  for (const query of ["CB059", "059", "cafe small", "tea bag", "cb-085"]) {
    assert.equal(matchesCatalogSearch(product, query), false, query);
  }
  assert.equal(matchesCatalogSearch(product, "058"), true);
});
test("handles blank searches and catalog entries without a SKU", () => {
  assert.equal(matchesCatalogSearch(product, " "), true);
  assert.equal(matchesCatalogSearch({ name: "Waakye", sku: null, unitCode: "PORTION", unitLabel: "Small plate" }, "waakye plate"), true);
  assert.equal(matchesCatalogSearch({ name: "Waakye" }, "missing"), false);
});
