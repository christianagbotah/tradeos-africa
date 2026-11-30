export type BusinessActionState = "OPEN" | "DONE" | "SNOOZED" | "CANCELED";

export interface BusinessActionItem {
  id: string;
  businessId: string;
  branchId: string | null;
  title: string;
  reason: string;
  state: BusinessActionState;
  assignedUserId: string | null;
  dueAt: string | null;
  sourceAttentionId: string | null;
  sourceAutomationRunId: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface BusinessActionListResponse {
  businessId: string;
  branchId: string | null;
  generatedAt: string;
  items: BusinessActionItem[];
  /** Number newly created by the current explicit Generate request. */
  createdCount?: number;
}
export interface BusinessActionTransition {
  state: BusinessActionState;
  /** Mandatory optimistic concurrency check. */
  expectedState: BusinessActionState;
  /** Reviewed server revision; newer clients send it to reject reopened stale tasks. */
  expectedUpdatedAt?: string;
}

export interface BusinessActionAuditEvent {
  id: string;
  actionId: string;
  actorUserId: string;
  actorDisplayName: string;
  eventType: "CREATED" | "STATE_CHANGED";
  fromState: BusinessActionState | null;
  toState: BusinessActionState;
  occurredAt: string;
}

export interface BusinessActionHistoryResponse {
  businessId: string;
  branchId: string | null;
  actionId: string;
  events: BusinessActionAuditEvent[];
}

/** Read-only provenance, not a live financial recommendation or raw evidence dump. */
export interface BusinessActionExplanation {
  businessId: string;
  branchId: string | null;
  actionId: string;
  origin: "ALERT" | "APPROVED_AUTOMATION" | "UNAVAILABLE";
  recordedReason: string;
  sourceAlert: {
    ruleCode: string;
    severity: string;
    state: "OPEN" | "RESOLVED" | "DISMISSED";
    lastSeenAt: string;
  } | null;
  approval: { approvedAt: string; policyVersion: number } | null;
}
