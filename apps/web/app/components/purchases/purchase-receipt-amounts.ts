import { SALE_QUANTITY_SCALE, saleQuantityUnits } from "@tradeos/contracts";

export type PurchaseReceiptAmountLine = {
  itemId: string;
  purchaseUnitCode: string;
  quantity: number;
  unitCostMinor: number;
};

/** Match the server's scaled integer half-up rounding for each receipt line. */
export function purchaseReceiptLineMinor(unitCostMinor: number, quantity: number): number | null {
  const units = saleQuantityUnits(quantity);
  if (units === null || !Number.isSafeInteger(unitCostMinor) || unitCostMinor < 0) return null;
  const scale = BigInt(SALE_QUANTITY_SCALE);
  const amount = (BigInt(unitCostMinor) * BigInt(units) + scale / 2n) / scale;
  return amount <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(amount) : null;
}

export function purchaseReceiptPreview(lines: readonly PurchaseReceiptAmountLine[], linkedOrder: boolean) {
  let total = 0n;
  let validLineCount = 0;
  for (const line of lines) {
    const amount = purchaseReceiptLineMinor(line.unitCostMinor, line.quantity);
    if (amount === null) return { totalMinor: null, validLineCount: 0 };
    // An untouched extra row is not a receipt line.
    if (!linkedOrder && !line.itemId && !line.purchaseUnitCode && line.unitCostMinor === 0) continue;
    if (!line.itemId || !line.purchaseUnitCode) return { totalMinor: null, validLineCount: 0 };
    // A zero actual quantity on an issued PO means this line has not arrived.
    if (linkedOrder && line.quantity === 0) continue;
    if (line.quantity <= 0) return { totalMinor: null, validLineCount: 0 };
    total += BigInt(amount);
    validLineCount++;
    if (total > BigInt(Number.MAX_SAFE_INTEGER)) return { totalMinor: null, validLineCount: 0 };
  }
  return { totalMinor: Number(total), validLineCount };
}
