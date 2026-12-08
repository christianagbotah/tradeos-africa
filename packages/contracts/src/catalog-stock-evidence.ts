export interface CatalogStockEvidence {
  stockUnitCode: string;
  available: number;
  reservedForPickup?: number;
  sellableAvailable?: number;
  availabilityVerified?: boolean;
}

/** Last-known availability is a stock hint, never a reservation or permission. */
export function verifiedSellableStock(row: CatalogStockEvidence | undefined, stockUnit: string | null): number | null {
  if (!row || !stockUnit || row.stockUnitCode !== stockUnit || row.availabilityVerified === false ||
      !Number.isFinite(row.available)) return null;
  if (row.reservedForPickup === undefined && row.sellableAvailable === undefined) return row.available;
  if (typeof row.reservedForPickup !== "number" || !Number.isFinite(row.reservedForPickup) || row.reservedForPickup < 0 ||
      typeof row.sellableAvailable !== "number" || !Number.isFinite(row.sellableAvailable) ||
      row.sellableAvailable !== Math.max(0, row.available - row.reservedForPickup)) return null;
  return row.sellableAvailable;
}
