import type {
  BusinessActionAuditEvent,
  BusinessActionExplanation,
  BusinessActionHistoryResponse,
  BusinessActionItem,
  BusinessActionListResponse,
  BusinessActionState,
  BusinessActionTransition,
} from "@tradeos/contracts";
import { isBusinessReviewOutcome } from "@tradeos/contracts";
import type { DatabasePool } from "../db.js";
import { withTransaction } from "../db.js";

type ActionRow = {
  id: string;
  business_id: string;
  branch_id: string | null;
  title: string;
  reason: string;
  state: BusinessActionState;
  assigned_user_id: string | null;
  due_at: Date | null;
  source_attention_id: string | null;
  source_automation_run_id: string | null;
  created_at: Date;
  updated_at: Date;
  completed_at: Date | null;
  review_count?: number;
  review_negative?: number;
};
const ACTION_COLUMNS = `id,business_id,branch_id,title,reason,state,assigned_user_id,
  due_at,source_attention_id,source_automation_run_id,created_at,updated_at,completed_at`;
const STATES: ReadonlySet<string> = new Set(["OPEN", "DONE", "SNOOZED", "CANCELED"]);

export class BusinessActionError extends Error {
  constructor(message: string, readonly statusCode = 400, readonly code = "BUSINESS_ACTION_INVALID") {
    super(message);
  }
}

/** Read-only view of current branch-scoped actions; never returns another tenant's actions. */
export async function listBusinessActions(
  pool: DatabasePool,
  businessId: string,
  branchId: string | null,
): Promise<BusinessActionListResponse> {
  const result = await pool.query<ActionRow>(
    `WITH candidates AS (
      SELECT t.*,a.rule_code,a.severity AS source_severity,
        CASE t.state WHEN 'OPEN' THEN 1 WHEN 'SNOOZED' THEN 2 ELSE 3 END AS state_rank,
        CASE WHEN t.state IN ('OPEN','SNOOZED') THEN
          CASE a.severity WHEN 'CRITICAL' THEN 1 WHEN 'HIGH' THEN 2 WHEN 'MEDIUM' THEN 3 ELSE 4 END
          ELSE 5 END AS severity_rank
      FROM business_action_items t
      LEFT JOIN business_attention_items a ON a.id=t.source_attention_id
        AND a.business_id=t.business_id AND a.branch_id IS NOT DISTINCT FROM t.branch_id
      WHERE t.business_id=$1 AND t.branch_id IS NOT DISTINCT FROM $2::uuid
      ORDER BY state_rank,severity_rank,t.updated_at DESC,t.id LIMIT 100
    ), distinct_reviews AS (
      SELECT DISTINCT ON(a.id) a.id,a.rule_code,a.severity,t.completed_at,e.outcome
      FROM business_action_items t
      JOIN business_attention_items a ON a.id=t.source_attention_id
        AND a.business_id=t.business_id AND a.branch_id IS NOT DISTINCT FROM t.branch_id
      JOIN LATERAL (
        SELECT CASE WHEN count(*)=1 THEN min(evidence->>'reviewOutcome') END AS outcome
        FROM business_action_events
        WHERE business_id=t.business_id AND action_id=t.id
          AND event_type='STATE_CHANGED' AND to_state='DONE' AND occurred_at=t.completed_at
      ) e ON true
      WHERE t.business_id=$1 AND t.branch_id IS NOT DISTINCT FROM $2::uuid
        AND t.state='DONE' AND t.completed_at BETWEEN now()-interval '720 hours' AND now()
        AND a.severity IN ('MEDIUM','LOW')
        AND e.outcome IN ('USEFUL','NOT_USEFUL','UNSURE')
      ORDER BY a.id,t.completed_at DESC,t.id
    ), recent AS (
      SELECT * FROM distinct_reviews ORDER BY completed_at DESC,id LIMIT 200
    ), feedback AS (
      SELECT rule_code,severity,count(*)::int AS reviewed,
        count(*) FILTER(WHERE outcome='NOT_USEFUL')::int AS negative
      FROM recent GROUP BY rule_code,severity
      HAVING count(*)>=3 AND count(*) FILTER(WHERE outcome='USEFUL')=0
        AND count(*) FILTER(WHERE outcome='NOT_USEFUL')*4>=count(*)*3
    )
    SELECT c.*,f.reviewed AS review_count,f.negative AS review_negative
    FROM candidates c LEFT JOIN feedback f
      ON f.rule_code=c.rule_code AND f.severity=c.source_severity
      AND c.state IN ('OPEN','SNOOZED') AND c.due_at IS NULL
      AND c.source_severity IN ('MEDIUM','LOW')
    ORDER BY c.state_rank,c.severity_rank,(f.reviewed IS NOT NULL),c.updated_at DESC,c.id`,
    [businessId, branchId],
  );
  return {
    businessId,
    branchId,
    generatedAt: new Date().toISOString(),
    items: result.rows.map(mapRow),
  };
}

/**
 * Deterministically converts active alerts into follow-up tasks upon an explicit
 * permitted user action. Every alert instance creates at most one task, even with
 * retries and concurrent requests. No money, stock, customer credit or permissions
 * are modified.
 */
export async function generateBusinessActions(
  pool: DatabasePool,
  businessId: string,
  branchId: string | null,
  actorUserId: string,
): Promise<BusinessActionListResponse> {
  const createdCount = await withTransaction(pool, async (client) => {
    const scope = await client.query(
      `SELECT id FROM businesses WHERE id=$1 AND status='ACTIVE'`,
      [businessId],
    );
    if (!scope.rows[0]) {
      throw new BusinessActionError("Business access is unavailable.", 403, "BUSINESS_ACCESS_DENIED");
    }
    const created = await client.query<{ id: string }>(
      `INSERT INTO business_action_items(
        business_id,branch_id,title,reason,state,source_attention_id,idempotency_key
      )
      SELECT a.business_id,a.branch_id,
             'Review: ' || a.title,a.summary,'OPEN',a.id,'ATTENTION:' || a.id::text
      FROM business_attention_items a
      WHERE a.business_id=$1 AND a.branch_id IS NOT DISTINCT FROM $2::uuid
        AND a.state='OPEN' AND a.severity IN ('CRITICAL','HIGH','MEDIUM')
      ORDER BY CASE a.severity WHEN 'CRITICAL' THEN 1 WHEN 'HIGH' THEN 2 ELSE 3 END,
               a.last_seen_at DESC,a.id
      LIMIT 50
      ON CONFLICT (business_id,idempotency_key) WHERE idempotency_key IS NOT NULL
      DO NOTHING
      RETURNING id`,
      [businessId, branchId],
    );
    for (const row of created.rows) {
      await client.query(
        `INSERT INTO business_action_events(
          business_id,action_id,actor_user_id,event_type,from_state,to_state,evidence
        ) VALUES($1,$2,$3,'CREATED',NULL,'OPEN',$4::jsonb)`,
        [businessId, row.id, actorUserId, JSON.stringify({ origin: "ACTIVE_BUSINESS_ATTENTION" })],
      );
    }
    return created.rowCount ?? 0;
  });
  return { ...(await listBusinessActions(pool, businessId, branchId)), createdCount };
}

/**
 * Explicit user transition, serialized under row lock. A state change is
 * rejected when the UI holds stale data, and a successful transition always
 * produces one immutable audit event.
 */
export async function transitionBusinessAction(
  pool: DatabasePool,
  input: {
    businessId: string;
    branchId: string | null;
    actionId: string;
    actorUserId: string;
    transition: BusinessActionTransition;
  },
): Promise<BusinessActionItem> {
  const { businessId, branchId, actionId, actorUserId, transition } = input;
  if (!transition || !STATES.has(transition.state) || !STATES.has(transition.expectedState)) {
    throw new BusinessActionError("A supported state and expectedState are required.");
  }
  const outcome=transition.reviewOutcome;
  if(outcome!==undefined&&(!isBusinessReviewOutcome(outcome)||transition.state!=="DONE"||transition.expectedState==="DONE"||typeof transition.expectedUpdatedAt!=="string")){
    throw new BusinessActionError("Review feedback requires a new completion and its reviewed revision.");
  }
  return withTransaction(pool, async (client) => {
    const found = await client.query<ActionRow>(
      `SELECT ${ACTION_COLUMNS} FROM business_action_items
        WHERE id=$1 AND business_id=$2 AND branch_id IS NOT DISTINCT FROM $3::uuid
        FOR UPDATE`,
      [actionId, businessId, branchId],
    );
    const existing = found.rows[0];
    if (!existing) throw new BusinessActionError("Follow-up task was not found.", 404, "BUSINESS_ACTION_NOT_FOUND");
    // Optional reviewed revision preserves old clients while preventing stale
    // native/web actions even when the state was changed and then reopened.
    const expectedUpdatedAt=(transition as BusinessActionTransition & {expectedUpdatedAt?:unknown}).expectedUpdatedAt;
    if(expectedUpdatedAt!==undefined&&(typeof expectedUpdatedAt!=="string"||!Number.isFinite(Date.parse(expectedUpdatedAt))))throw new BusinessActionError("Invalid expected task revision.");
    if (existing.state !== transition.expectedState || (expectedUpdatedAt!==undefined&&expectedUpdatedAt!==existing.updated_at.toISOString())) {
      throw new BusinessActionError("This task was updated elsewhere. Refresh to see its current state.", 409, "BUSINESS_ACTION_STALE");
    }
    if (existing.state === transition.state) return mapRow(existing);
    const updated = await client.query<ActionRow>(
      `UPDATE business_action_items
        SET state=$4, updated_at=GREATEST(clock_timestamp(),date_trunc('milliseconds',updated_at)+interval '1 millisecond'),
          completed_at=CASE WHEN $4='DONE' THEN now() ELSE NULL END
        WHERE id=$1 AND business_id=$2 AND branch_id IS NOT DISTINCT FROM $3::uuid
        RETURNING ${ACTION_COLUMNS}`,
      [actionId, businessId, branchId, transition.state],
    );
    await client.query(
      `INSERT INTO business_action_events(
        business_id,action_id,actor_user_id,event_type,from_state,to_state,evidence
      ) VALUES($1,$2,$3,'STATE_CHANGED',$4,$5,$6::jsonb)`,
      [businessId, actionId, actorUserId, existing.state, transition.state, JSON.stringify(outcome===undefined?{}:{reviewOutcome:outcome})],
    );
    return mapRow(updated.rows[0]!);
  });
}

/** Read-only, scoped audit history: no history for an action in another business or branch. */
export async function listBusinessActionHistory(
  pool: DatabasePool,
  businessId: string,
  branchId: string | null,
  actionId: string,
): Promise<BusinessActionHistoryResponse> {
  const present = await pool.query(
    `SELECT 1 FROM business_action_items
       WHERE id=$1 AND business_id=$2 AND branch_id IS NOT DISTINCT FROM $3::uuid`,
    [actionId, businessId, branchId],
  );
  if (!present.rows[0]) {
    throw new BusinessActionError("Follow-up task was not found.", 404, "BUSINESS_ACTION_NOT_FOUND");
  }
  const result = await pool.query<{
    id: string; action_id: string; actor_user_id: string; actor_display_name: string;
    event_type: "CREATED" | "STATE_CHANGED"; from_state: BusinessActionState | null;
    to_state: BusinessActionState; occurred_at: Date; review_outcome: unknown;
  }>(
    `SELECT e.id,e.action_id,e.actor_user_id,COALESCE(u.display_name,'Former user') AS actor_display_name,
      e.event_type,e.from_state,e.to_state,e.occurred_at,CASE WHEN e.event_type='STATE_CHANGED' AND e.to_state='DONE' THEN e.evidence->>'reviewOutcome' END AS review_outcome
      FROM business_action_events e
      LEFT JOIN app_users u ON u.id=e.actor_user_id
      WHERE e.business_id=$1 AND e.action_id=$2
      ORDER BY e.occurred_at DESC,e.id DESC LIMIT 100`,
    [businessId, actionId],
  );
  const events: BusinessActionAuditEvent[] = result.rows.map((row) => ({
    id: row.id, actionId: row.action_id, actorUserId: row.actor_user_id,
    actorDisplayName: row.actor_display_name, eventType: row.event_type,
    fromState: row.from_state, toState: row.to_state,
    ...(isBusinessReviewOutcome(row.review_outcome)?{reviewOutcome:row.review_outcome}:{}),
    occurredAt: row.occurred_at.toISOString(),
  }));
  return { businessId, branchId, actionId, events };
}

/** Source metadata is deliberately allow-listed. Join on both tenant and exact
 * branch, and never return raw alert evidence, automation input or output. */
export async function explainBusinessAction(
  pool: DatabasePool, businessId: string, branchId: string | null, actionId: string,
): Promise<BusinessActionExplanation> {
  const result = await pool.query<{
    reason: string; source_attention_id: string | null; source_automation_run_id: string | null;
    alert_id: string | null; rule_code: string | null; severity: string | null;
    alert_state: "OPEN" | "RESOLVED" | "DISMISSED" | null; last_seen_at: Date | null;
    run_id: string | null; approved_at: Date | null; policy_version: number | null;
  }>(
    `SELECT t.reason,t.source_attention_id,t.source_automation_run_id,
       a.id AS alert_id,a.rule_code,a.severity,a.state AS alert_state,a.last_seen_at,
       r.id AS run_id,r.approved_at,r.policy_version
     FROM business_action_items t
     LEFT JOIN business_attention_items a ON a.id=t.source_attention_id
       AND a.business_id=t.business_id AND a.branch_id IS NOT DISTINCT FROM t.branch_id
     LEFT JOIN business_automation_runs r ON r.id=t.source_automation_run_id
       AND r.business_id=t.business_id AND r.branch_id IS NOT DISTINCT FROM t.branch_id
       AND r.state='SUCCEEDED' AND r.approved_at IS NOT NULL AND r.approved_by_user_id IS NOT NULL
     WHERE t.id=$1 AND t.business_id=$2 AND t.branch_id IS NOT DISTINCT FROM $3::uuid`,
    [actionId,businessId,branchId],
  );
  const row = result.rows[0];
  if (!row) throw new BusinessActionError("Follow-up task was not found.",404,"BUSINESS_ACTION_NOT_FOUND");
  const sourceAlert = row.alert_id && row.rule_code && row.severity && row.alert_state && row.last_seen_at
    ? {ruleCode:row.rule_code,severity:row.severity,state:row.alert_state,lastSeenAt:row.last_seen_at.toISOString()}
    : null;
  const approval = row.run_id && row.approved_at && row.policy_version !== null
    ? {approvedAt:row.approved_at.toISOString(),policyVersion:row.policy_version} : null;
  const origin = row.source_automation_run_id
    ? (approval && sourceAlert ? "APPROVED_AUTOMATION" : "UNAVAILABLE")
    : sourceAlert ? "ALERT" : "UNAVAILABLE";
  return {businessId,branchId,actionId,origin,recordedReason:row.reason,sourceAlert,approval};
}

function mapRow(row: ActionRow): BusinessActionItem {
  return {
    id: row.id, businessId: row.business_id, branchId: row.branch_id,
    title: row.title, reason: row.reason, state: row.state,
    assignedUserId: row.assigned_user_id,
    dueAt: row.due_at?.toISOString() ?? null,
    sourceAttentionId: row.source_attention_id,
    sourceAutomationRunId: row.source_automation_run_id,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    completedAt: row.completed_at?.toISOString() ?? null,
    ...(row.review_count!=null&&row.review_negative!=null?{
      reviewPriority:{basis:"RECENT_LOW_USEFULNESS",reviewed:row.review_count,notUseful:row.review_negative}
    }:{}),
  };
}
