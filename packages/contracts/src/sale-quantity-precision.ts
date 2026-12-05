/** Quantities persisted by commerce use up to eight decimal places.
 * Reject evidence that cannot be represented exactly at that scale.
 */
export const SALE_QUANTITY_SCALE = 100_000_000;

export function saleQuantityUnits(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  const units = Math.round(value * SALE_QUANTITY_SCALE);
  if (!Number.isSafeInteger(units) || units / SALE_QUANTITY_SCALE !== value) return null;
  return units;
}

export function remainingSaleQuantity(sold: unknown, returned: unknown): number {
  const soldUnits = saleQuantityUnits(sold);
  const returnedUnits = saleQuantityUnits(returned);
  if (soldUnits === null || returnedUnits === null || returnedUnits > soldUnits) return 0;
  return (soldUnits - returnedUnits) / SALE_QUANTITY_SCALE;
}
