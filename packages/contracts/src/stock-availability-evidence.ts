export interface StockAvailabilityEvidence {
  stockUnitCode: string;
  available: number;
  reservedForPickup?: number;
  sellableAvailable?: number;
}

/** Last-known stock is advisory, never a reservation or authority to sell. */
export function lastKnownSellableStock(row: StockAvailabilityEvidence | undefined, unit: string | null): number | null {
  if (!row || !unit || row.stockUnitCode !== unit || !Number.isFinite(row.available)) return null;
  if (row.reservedForPickup === undefined && row.sellableAvailable === undefined) return row.available;
  if (typeof row.reservedForPickup !== "number" || !Number.isFinite(row.reservedForPickup) || row.reservedForPickup < 0 ||
      typeof row.sellableAvailable !== "number" || !Number.isFinite(row.sellableAvailable) ||
      row.sellableAvailable !== Math.max(0, row.available - row.reservedForPickup)) return null;
  return row.sellableAvailable;
}
