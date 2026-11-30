import { formatMoneyInput, getCurrencyMeta } from "@tradeos/contracts";

/** Format recorded minor units without guessing a currency exponent or rounding
 * through floating point. Keep the established compact cedi display. */
export function formatQuestionMoney(minor: number, code: string, signed = false): string {
  const meta = getCurrencyMeta(code);
  if (!meta || !Number.isSafeInteger(minor)) return "Amount unavailable";
  const exact = formatMoneyInput(Math.abs(minor), code);
  if (exact === null) return "Amount unavailable";
  const [whole, fraction] = exact.split(".");
  const grouped = whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const amount = fraction === undefined ? grouped : grouped + "." + fraction;
  return (minor < 0 ? "−" : minor > 0 && signed ? "+" : "") +
    meta.symbol + (code.toUpperCase() === "GHS" ? "" : " ") + amount;
}
