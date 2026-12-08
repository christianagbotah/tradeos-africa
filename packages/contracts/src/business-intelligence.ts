import { formatMoney, isSupportedCurrency } from "./currency-metadata.js";
import type { BusinessHealthConfidence, BusinessHealthStatus, BusinessInsightEvidence, BusinessInsightSeverity, CfoActionArea, CfoActionPriority } from "./insights.js";
import type { FinancialPeriod } from "./reports.js";

export type BusinessBriefingRange = "today" | "week" | "month";
export type BusinessBriefingDataQuality = "INSUFFICIENT" | "LIMITED" | "ESTABLISHED";

/** Read-only, deterministic decision support sourced from reconciled financial reports.
 * This contract does not represent an LLM prediction or authorization to post transactions.
 */
export interface BusinessBriefing {
  businessId: string;
  branchId: string | null;
  currencyCode: string;
  generatedAt: string;
  period: FinancialPeriod;
  range: BusinessBriefingRange;
  engine: "DETERMINISTIC_HEALTH_V1";
  dataQuality: BusinessBriefingDataQuality;
  dataQualityMessage: string;
  health: {
    status: BusinessHealthStatus;
    score: number | null;
    confidence: BusinessHealthConfidence;
    headline: string;
  };
  metrics: {
    salesCount: number;
    returnCount: number;
    netRevenueMinor: number;
    grossProfitMinor: number;
    expenseMinor: number;
    operatingProfitMinor: number;
    netCashMovementMinor: number;
    cashBalanceMinor: number;
    receivablesMinor: number;
    payablesMinor: number;
  };
  inventorySnapshotAt: string;
  inventorySnapshotAligned: boolean;
  signals: Array<{
    code: string;
    severity: BusinessInsightSeverity;
    title: string;
    message: string;
    evidence: BusinessInsightEvidence[];
  }>;
  actions: Array<{
    code: string;
    priority: CfoActionPriority;
    area: CfoActionArea;
    title: string;
    reason: string;
    action: string;
    href: string;
    evidence: BusinessInsightEvidence[];
  }>;
}


const BRIEFING_EVIDENCE_UNITS = new Set(["PERCENT", "MONTHS", "RATIO", "MINOR", "COUNT"]);
const BRIEFING_ACTION_ROUTES = new Set(["/catalog", "/cashbook", "/customers", "/purchases", "/inventory", "/returns", "/reports"]);

function validBriefingEvidence(value: unknown): value is BusinessInsightEvidence {
  if (!value || typeof value !== "object") return false;
  const e = value as BusinessInsightEvidence;
  return typeof e.key === "string" && e.key.length > 0 &&
    typeof e.label === "string" && e.label.length > 0 && Number.isFinite(e.value) &&
    BRIEFING_EVIDENCE_UNITS.has(e.unit) &&
    (!(e.unit === "MINOR" || e.unit === "COUNT") || Number.isSafeInteger(e.value)) &&
    (e.unit !== "COUNT" || e.value >= 0);
}

function validEvidenceList(value: unknown): value is BusinessInsightEvidence[] {
  return Array.isArray(value) && value.every(validBriefingEvidence) &&
    new Set(value.map(e => e.key)).size === value.length;
}

export function formatBriefingEvidence(e: BusinessInsightEvidence, currencyCode: string): string {
  if (e.unit === "MINOR") return formatMoney(e.value, currencyCode);
  const value = new Intl.NumberFormat("en-GH", { maximumFractionDigits: 2 }).format(e.value);
  return e.unit === "PERCENT" ? `${value}%` : e.unit === "MONTHS" ? `${value} months` :
    e.unit === "RATIO" ? `${value}×` : value;
}

/** Validate the server response against the currently selected, authorized scope.
 * Both clients fail closed on malformed figures, untrusted action links or stale scope.
 */
export function validBriefing(input: unknown, businessId: string, branchId: string, currencyCode: string, range: BusinessBriefingRange): input is BusinessBriefing {
  if (!input || typeof input !== "object") return false;
  const b = input as BusinessBriefing;
  if (b.businessId !== businessId || b.branchId !== branchId || b.currencyCode !== currencyCode ||
    !isSupportedCurrency(currencyCode) || b.range !== range || b.engine !== "DETERMINISTIC_HEALTH_V1" ||
    !["INSUFFICIENT", "LIMITED", "ESTABLISHED"].includes(b.dataQuality) ||
    typeof b.dataQualityMessage !== "string" || typeof b.generatedAt !== "string" ||
    !b.period || typeof b.period.timezone !== "string" ||
    typeof b.period.from !== "string" || typeof b.period.to !== "string" ||
    !b.health || typeof b.health.headline !== "string" ||
    !["LOW", "MEDIUM", "HIGH"].includes(b.health.confidence) ||
    !["EXCELLENT", "GOOD", "WATCH", "AT_RISK", "INSUFFICIENT_DATA"].includes(b.health.status) ||
    (b.health.score !== null && (!Number.isFinite(b.health.score) || b.health.score < 0 || b.health.score > 100)) ||
    !b.metrics || !Array.isArray(b.actions) || b.actions.length > 5 ||
    !Array.isArray(b.signals) || b.signals.length > 8 ||
    typeof b.inventorySnapshotAligned !== "boolean" || typeof b.inventorySnapshotAt !== "string" ||
    !Number.isFinite(Date.parse(b.inventorySnapshotAt))) return false;
  const from = Date.parse(b.period.from), to = Date.parse(b.period.to), generated = Date.parse(b.generatedAt);
  if (![from, to, generated].every(Number.isFinite) || from >= to || to > generated + 60000) return false;
  if ((b.dataQuality === "INSUFFICIENT") !== (b.health.status === "INSUFFICIENT_DATA")) return false;
  if (b.dataQuality === "INSUFFICIENT" && (b.actions.length !== 0 || b.signals.length !== 0)) return false;
  try { new Intl.DateTimeFormat("en-GH", { timeZone: b.period.timezone }); } catch { return false; }
  const m = b.metrics;
  if (![m.netRevenueMinor, m.grossProfitMinor, m.expenseMinor, m.operatingProfitMinor,
    m.cashBalanceMinor, m.receivablesMinor, m.netCashMovementMinor, m.payablesMinor,
    m.salesCount, m.returnCount].every(Number.isSafeInteger) || m.salesCount < 0 || m.returnCount < 0) return false;
  return b.actions.every(a => !!a && typeof a.code === "string" && a.code.length > 0 &&
    typeof a.title === "string" && typeof a.reason === "string" && typeof a.action === "string" &&
    ["URGENT", "HIGH", "MEDIUM", "LOW"].includes(a.priority) &&
    ["CASH", "CUSTOMERS", "INVENTORY", "SALES", "EXPENSES", "PRICING", "BRANCHES", "REPORTS"].includes(a.area) &&
    BRIEFING_ACTION_ROUTES.has(a.href) && validEvidenceList(a.evidence)) &&
    new Set(b.actions.map(a => a.code)).size === b.actions.length &&
    b.signals.every(s => !!s && typeof s.code === "string" && s.code.length > 0 &&
      typeof s.title === "string" && typeof s.message === "string" &&
      ["CRITICAL", "WARNING", "OPPORTUNITY", "POSITIVE", "INFO"].includes(s.severity) &&
      validEvidenceList(s.evidence)) && new Set(b.signals.map(s => s.code)).size === b.signals.length;
}
