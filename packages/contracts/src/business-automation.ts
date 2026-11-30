export type MerchantAlertThreshold = "MEDIUM" | "HIGH" | "CRITICAL";
export type MerchantAutomationState = "WAITING_APPROVAL" | "SUCCEEDED" | "REJECTED" | "CANCELED";

export interface MerchantAutomationPolicy {
  id: string;
  businessId: string;
  branchId: string;
  enabled: boolean;
  minSeverity: MerchantAlertThreshold;
  policyVersion: number;
  approvalRole: "OWNER";
  updatedAt: string;
}
export interface MerchantAutomationRun {
  id: string;
  policyVersion: number;
  state: MerchantAutomationState;
  sourceAttentionId: string;
  title: string;
  summary: string;
  severity: string;
  createdAt: string;
  approvedAt: string | null;
  rejectedAt: string | null;
  outputSummary: Record<string, unknown>;
}
/** Last 30 days of proposal creation, with current recorded task states.
 * Completion is not proof of business impact, financial gain or relevance.
 */
export interface MerchantAutomationEffectiveness {
 windowDays:30;
 windowStart:string;
 windowEnd:string;
 proposals:number;
 approved:number;
 rejected:number;
 pending:number;
 canceled:number;
 other:number;
 automatedTasksCreated:number;
 automatedTasksCompleted:number;
 automatedTasksOpen:number;
 automatedTasksSnoozed:number;
 automatedTasksCanceled:number;
 manualTasksCreated:number;
 completionRate:number|null;
 medianCompletionHours:number|null;
 /** Feedback only for the current completion of each approved automated task. */
 reviewFeedback?:{useful:number;notUseful:number;unsure:number;unrated:number};
}
export interface MerchantAutomationView {
  businessId: string;
  branchId: string;
  policy: MerchantAutomationPolicy | null;
  pending: MerchantAutomationRun[];
  recent: MerchantAutomationRun[];
  generatedAt: string;
  effectiveness?:MerchantAutomationEffectiveness;
}
export interface MerchantAutomationConfigUpdate {
  enabled: boolean;
  minSeverity: MerchantAlertThreshold;
  /** Null means no policy yet; otherwise prevents a stale device overwriting settings. */
  expectedVersion: number | null;
}
