import type { FinancialSummaryReport } from "@tradeos/contracts";

interface RecentSale {
  totalMinor: number;
  refundTotalMinor: number;
  status: string;
  currencyCode: string;
}
export type DashboardRevenueStat = {
  label: string;
  minor: number | null;
  currencyCode: string;
  hint: string;
  source: "CANONICAL_REPORT" | "RECENT_RECEIPTS" | "UNAVAILABLE";
};

/** Never represent the last eight sales as an entire business day's revenue. */
export function deriveDashboardRevenue(input: {
  mayReadFinancialReport: boolean;
  report: FinancialSummaryReport | null;
  recentSales: RecentSale[] | null;
  fallbackCurrencyCode: string;
  online: boolean;
  pendingSync: number;
  failedSync?: number;
}): DashboardRevenueStat {
  const { mayReadFinancialReport, report, recentSales,
    fallbackCurrencyCode, online, pendingSync, failedSync = 0 } = input;

  if (mayReadFinancialReport) {
    if (!report || !online || report.currencyCode !== fallbackCurrencyCode ||
        !Number.isSafeInteger(report.flow.netRevenueMinor) || !Number.isSafeInteger(report.flow.salesCount) || report.flow.salesCount < 0) {
      return {
        label: "Today's net revenue",
        minor: null, currencyCode: fallbackCurrencyCode, source: "UNAVAILABLE",
        hint: !online
          ? "Offline: daily report is not current"
          : "Daily revenue report unavailable",
      };
    }
    return {
      label: "Today's net revenue",
      minor: report.flow.netRevenueMinor,
      currencyCode: report.currencyCode,
      source: "CANONICAL_REPORT",
      hint: report.flow.salesCount.toLocaleString("en-GH") + " recorded sale(s)" +
        (pendingSync > 0 ? "; pending offline changes excluded" : "") +
        (failedSync > 0 ? "; unresolved sync changes excluded" : ""),
    };
  }

  const unavailable: DashboardRevenueStat = {
    label: "Recent net sales (up to 8)", minor: null, currencyCode: fallbackCurrencyCode,
    source: "UNAVAILABLE", hint: !online ? "Offline: recent sales are not current" : "Recent sales unavailable",
  };
  if (!online || !recentSales) return unavailable;
  // OPEN, VOID and cancelled records are not posted sales. Do not call net
  // accepted sale value cash receipts: credit and unsettled refunds can differ.
  const posted = recentSales.slice(0, 8).filter(s =>
    ["COMPLETED", "PARTIALLY_REFUNDED", "REFUNDED"].includes(s.status));
  if (posted.some(s => s.currencyCode !== fallbackCurrencyCode ||
      !Number.isSafeInteger(s.totalMinor) || s.totalMinor < 0 ||
      !Number.isSafeInteger(s.refundTotalMinor) || s.refundTotalMinor < 0 ||
      s.refundTotalMinor > s.totalMinor)) return unavailable;
  const minor = posted.reduce((sum, sale) => sum + sale.totalMinor - sale.refundTotalMinor, 0);
  if (!Number.isSafeInteger(minor)) return unavailable;
  return {
    label: "Recent net sales (up to 8)", minor, currencyCode: fallbackCurrencyCode,
    source: "RECENT_RECEIPTS",
    hint: "Posted sale value, not today's revenue or cash collected" +
      (pendingSync > 0 ? "; offline changes pending" : "") +
      (failedSync > 0 ? "; sync changes need review" : ""),
  };
}

/** Status describes the local queue, never a guarantee that every server receipt is resolved. */
export function deriveDashboardSync(queue: { pending: number; failed: number; online: boolean; lastError: string | null }) {
  if (queue.failed > 0) return {label:"Sync needs review",count:queue.failed,hint:queue.pending+" pending · check original transactions before retrying",warning:true};
  if (queue.lastError) return {label:"Sync interrupted",count:queue.pending,hint:"Check your connection and sync status",warning:true};
  if (!queue.online) return {label:"Offline queue",count:queue.pending,hint:"Reconnect to submit queued changes",warning:true};
  if (queue.pending > 0) return {label:"Pending sync",count:queue.pending,hint:"Queued changes will sync automatically",warning:true};
  return {label:"Local sync queue",count:0,hint:"No pending changes on this device",warning:false};
}
