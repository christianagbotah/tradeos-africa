import { saleQuantityUnits } from "./sale-quantity-precision.js";

export interface ReturnAmountBasis {
  netMinor: number;
  taxMinor: number;
  netReversedMinor: number;
  taxReversedMinor: number;
}

const validMinor = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** Allocate only the remaining cumulative share of a recorded sale-line amount. */
export function cumulativeReturnMinor(
  originalMinor: unknown, reversedMinor: unknown, sold: unknown, returned: unknown, requested: unknown,
): number | null {
  const s = saleQuantityUnits(sold);
  const r = saleQuantityUnits(returned);
  const q = saleQuantityUnits(requested);
  if (!validMinor(originalMinor) || !validMinor(reversedMinor) || reversedMinor > originalMinor ||
      s === null || s === 0 || r === null || q === null || r > s || q > s - r) return null;
  if (q === 0) return 0;
  const divisor = BigInt(s);
  const cumulative = Number((BigInt(originalMinor) * BigInt(r + q) + divisor / 2n) / divisor);
  // A legacy return may already have rounded above its proportional share.
  // Do not take money back from the customer or repeat that excess.
  return Math.max(0, cumulative - reversedMinor);
}

export function returnLineAmounts(
  line: { quantity: number; quantityReturned?: number; unitNetMinor: number; unitTaxMinor?: number; returnAmountBasis?: ReturnAmountBasis },
  quantity: number,
): { netMinor: number; taxMinor: number; refundMinor: number } | null {
  let netMinor: number | null;
  let taxMinor: number | null;
  if (line.returnAmountBasis !== undefined) {
    const basis = line.returnAmountBasis;
    if (!basis || typeof basis !== "object") return null;
    netMinor = cumulativeReturnMinor(basis.netMinor, basis.netReversedMinor, line.quantity, line.quantityReturned, quantity);
    taxMinor = cumulativeReturnMinor(basis.taxMinor, basis.taxReversedMinor, line.quantity, line.quantityReturned, quantity);
  } else {
    // Older API versions still use individual line rounding.
    if (!validMinor(line.unitNetMinor) || !validMinor(line.unitTaxMinor) || saleQuantityUnits(quantity) === null) return null;
    netMinor = Math.round(line.unitNetMinor * quantity);
    taxMinor = Math.round(line.unitTaxMinor * quantity);
  }
  if (!validMinor(netMinor) || !validMinor(taxMinor) || !validMinor(netMinor + taxMinor)) return null;
  return { netMinor, taxMinor, refundMinor: netMinor + taxMinor };
}
