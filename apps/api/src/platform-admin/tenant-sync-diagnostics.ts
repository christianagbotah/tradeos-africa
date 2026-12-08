import {withTransaction,type DatabasePool} from "../db.js";
import {PlatformAdminError,type PlatformAdminContext} from "./security.js";
const ROLES=new Set(["SUPER_ADMIN","PLATFORM_ADMIN","OPERATIONS","SUPPORT"]);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIMIT=50;
type Counts={pending:string;oldest_pending:Date|null;applied_recent:string;rejected_recent:string;future_receipts:string};
type BranchCounts=Counts&{scope:string;branch_id:string|null;branch_name:string|null};
function safeCount(raw:string){
 const n=Number(raw);
 if(!Number.isSafeInteger(n)||n<0)throw Error("Invalid diagnostic count");
 return n;
}
function mapCounts(r:Counts){
 return {receivedAwaitingReview:safeCount(r.pending),oldestReceivedAt:r.oldest_pending?.toISOString()??null,
  appliedReceiptsLast24h:safeCount(r.applied_recent),rejectedReceiptsLast24h:safeCount(r.rejected_recent),futureTimestampReceipts:safeCount(r.future_receipts)};
}
/** Operational metadata only. No tenant impersonation, transaction bodies,
 * mutation IDs, device keys, customer identifiers or ability to replay. */
export async function getTenantSyncDiagnostics(pool:DatabasePool,actor:PlatformAdminContext,businessId:string){
 if(!ROLES.has(actor.role))throw new PlatformAdminError("Support diagnostics permission required",403,"ADMIN_SYNC_DIAGNOSTICS_FORBIDDEN");
 if(!UUID.test(businessId))throw new PlatformAdminError("Tenant was not found",404,"ADMIN_TENANT_NOT_FOUND");
 return withTransaction(pool,async client=>{
  await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
  const business=(await client.query<{id:string;checked_at:Date}>("SELECT id,now() AS checked_at FROM businesses WHERE id=$1",[businessId])).rows[0];
  if(!business)throw new PlatformAdminError("Tenant was not found",404,"ADMIN_TENANT_NOT_FOUND");
  const counts=(await client.query<Counts>(`
   SELECT count(*) FILTER(WHERE status='RECEIVED')::text AS pending,
    min(received_at) FILTER(WHERE status='RECEIVED') AS oldest_pending,
    count(*) FILTER(WHERE status='APPLIED' AND received_at>=now()-interval '24 hours' AND received_at<=now())::text AS applied_recent,
    count(*) FILTER(WHERE status='REJECTED' AND received_at>=now()-interval '24 hours' AND received_at<=now())::text AS rejected_recent,
    count(*) FILTER(WHERE received_at>now())::text AS future_receipts
   FROM sync_mutations WHERE business_id=$1
  `,[business.id])).rows[0]!;
  const branchRows=await client.query<BranchCounts>(`
   WITH scoped AS (
    SELECT CASE WHEN m.branch_id IS NULL THEN 'UNASSIGNED' WHEN br.id IS NULL THEN 'SCOPE_REVIEW' ELSE 'BRANCH' END AS scope,
      br.id AS branch_id,br.name AS branch_name,m.status,m.received_at
    FROM sync_mutations m LEFT JOIN branches br ON br.id=m.branch_id AND br.business_id=m.business_id
    WHERE m.business_id=$1 AND (m.status='RECEIVED' OR m.received_at>=now()-interval '24 hours')
   )
   SELECT scope,branch_id,branch_name,
    count(*) FILTER(WHERE status='RECEIVED')::text AS pending,
    min(received_at) FILTER(WHERE status='RECEIVED') AS oldest_pending,
    count(*) FILTER(WHERE status='APPLIED' AND received_at>=now()-interval '24 hours' AND received_at<=now())::text AS applied_recent,
    count(*) FILTER(WHERE status='REJECTED' AND received_at>=now()-interval '24 hours' AND received_at<=now())::text AS rejected_recent,
    count(*) FILTER(WHERE received_at>now())::text AS future_receipts
   FROM scoped GROUP BY scope,branch_id,branch_name
   ORDER BY count(*) FILTER(WHERE status='RECEIVED') DESC,scope,branch_id NULLS FIRST LIMIT $2
  `,[business.id,LIMIT+1]);
  const device=(await client.query<{active:string;seen_recent:string;sync_recent:string;never_synced:string}>(`
   SELECT count(*) FILTER(WHERE status='ACTIVE')::text AS active,
    count(*) FILTER(WHERE status='ACTIVE' AND last_seen_at BETWEEN now()-interval '15 minutes' AND now())::text AS seen_recent,
    count(*) FILTER(WHERE status='ACTIVE' AND last_sync_at BETWEEN now()-interval '24 hours' AND now())::text AS sync_recent,
    count(*) FILTER(WHERE status='ACTIVE' AND last_sync_at IS NULL)::text AS never_synced
   FROM registered_devices WHERE business_id=$1
  `,[business.id])).rows[0]!;
  return {businessId:business.id,checkedAt:business.checked_at.toISOString(),receipts:mapCounts(counts),
   devices:{active:safeCount(device.active),seenLast15m:safeCount(device.seen_recent),syncedLast24h:safeCount(device.sync_recent),neverSynced:safeCount(device.never_synced)},
   branchGroups:branchRows.rows.slice(0,LIMIT).map(r=>({scope:r.scope,branchId:r.branch_id,branchName:r.branch_name,...mapCounts(r)})),
   branchGroupsLimited:branchRows.rows.length>LIMIT,canReplay:false,
   notice:"Server receipt counts use receipt time and current recorded state. They cannot see transactions still only on a device or certify economic posting. Resolve historical RECEIVED records through authorized review; do not replay blindly."};
 });
}
