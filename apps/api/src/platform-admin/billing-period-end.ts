import {withTransaction,type DatabasePool,type DatabaseClient} from "../db.js";
import {PlatformAdminError,type PlatformAdminContext} from "./security.js";

const ROLES=new Set(["SUPER_ADMIN","PLATFORM_ADMIN","BILLING"]);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=(message:string,code:string,status=409):never=>{throw new PlatformAdminError(message,status,code);};
function authorize(actor:PlatformAdminContext,id:string){
 if(!ROLES.has(actor.role))fail("Billing review permission required.","ADMIN_BILLING_WRITE_FORBIDDEN",403);
 if(!UUID.test(id))fail("Subscription not found.","ADMIN_SUBSCRIPTION_NOT_FOUND",404);
}
type Row={id:string;business_id:string;status:string;cancel_at_period_end:boolean;updated_at:Date;boundary_exact:string|null;due:boolean;business_status:string};
async function load(client:DatabaseClient,id:string,lock=false){
 const r=await client.query<Row>(`
 SELECT s.id,s.business_id,s.status,s.cancel_at_period_end,s.updated_at,b.status AS business_status,
  to_char((CASE WHEN s.status='TRIALING' THEN s.trial_ends_at ELSE s.current_period_ends_at END) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS boundary_exact,
  COALESCE((CASE WHEN s.status='TRIALING' THEN s.trial_ends_at ELSE s.current_period_ends_at END)<=clock_timestamp(),false) AS due
 FROM business_subscriptions s JOIN businesses b ON b.id=s.business_id WHERE s.id=$1 ${lock?"FOR UPDATE OF s":""}
 `,[id]);
 return r.rows[0];
}
async function review(client:DatabaseClient,row:Row,lock=false){
 const action=row.cancel_at_period_end&&["ACTIVE","PAST_DUE","PAUSED","TRIALING"].includes(row.status)?"CANCEL":row.status==="TRIALING"?"EXPIRE_TRIAL":null;
 const result={subscriptionId:row.id,subscriptionVersion:row.updated_at.toISOString(),boundary:row.boundary_exact,action,status:row.status,decision:"POLICY_REVIEW",futureInvoiceCount:0,openInvoiceCount:0,pendingCheckoutCount:0};
 if(!action||!row.boundary_exact||row.business_status==="CLOSED")return result;
 if(!row.due)return {...result,decision:"NOT_DUE"};
 // Lock invoice rows before re-reading payment/checkout evidence; payment and
 // checkout writers take the same invoice locks. Keep all ledger records intact.
 if(lock)await client.query("SELECT id FROM subscription_invoices WHERE business_id=$1 AND status<>'VOID' ORDER BY id FOR UPDATE",[row.business_id]);
 const counts=(await client.query<{future:string;open:string;pending:string}>(`
 SELECT count(*) FILTER(WHERE period_end>$2::timestamptz AND status<>'VOID')::text AS future,
  count(*) FILTER(WHERE status IN ('OPEN','PARTIALLY_PAID'))::text AS open,
  (SELECT count(*) FROM subscription_checkout_attempts c JOIN subscription_invoices i ON i.id=c.invoice_id AND i.business_id=c.business_id
   WHERE c.business_id=$1 AND c.state IN ('PREPARED','READY','PENDING_VERIFICATION'))::text AS pending
 FROM subscription_invoices WHERE business_id=$1
 `,[row.business_id,row.boundary_exact])).rows[0]!;
 const futureInvoiceCount=Number(counts.future),openInvoiceCount=Number(counts.open),pendingCheckoutCount=Number(counts.pending);
 if(![futureInvoiceCount,openInvoiceCount,pendingCheckoutCount].every(n=>Number.isSafeInteger(n)&&n>=0))return fail("Billing evidence could not be reconciled.","ADMIN_PERIOD_END_INTEGRITY");
 return {...result,futureInvoiceCount,openInvoiceCount,pendingCheckoutCount,decision:futureInvoiceCount?"FUTURE_INVOICE_REVIEW":pendingCheckoutCount?"PENDING_CHECKOUT_REVIEW":"READY_FOR_DECISION"};
}
export async function getPeriodEndReview(pool:DatabasePool,actor:PlatformAdminContext,id:string){
 authorize(actor,id);
 return withTransaction(pool,async client=>{
  await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
  const row=await load(client,id);
  if(!row)return fail("Subscription not found.","ADMIN_SUBSCRIPTION_NOT_FOUND",404);
  return review(client,row);
 });
}
type Decision={subscriptionVersion?:unknown;boundary?:unknown;action?:unknown;reason?:unknown;confirmed?:unknown};
export async function finalizePeriodEnd(pool:DatabasePool,actor:PlatformAdminContext,id:string,input:Decision){
 authorize(actor,id);id=id.toLowerCase();
 if(input.confirmed!==true||!["CANCEL","EXPIRE_TRIAL"].includes(String(input.action))||
  typeof input.subscriptionVersion!=="string"||typeof input.boundary!=="string"||typeof input.reason!=="string"||!input.reason.trim()||input.reason.trim().length>500)
  return fail("Confirm the reviewed decision and provide a reason.","ADMIN_PERIOD_END_INPUT_INVALID",400);
 const reason=input.reason.trim();
 const evidence={subscriptionVersion:input.subscriptionVersion,boundary:input.boundary,action:input.action};
 return withTransaction(pool,async client=>{
  const locked=(await client.query<{id:string}>(`SELECT b.id FROM businesses b JOIN business_subscriptions s ON s.business_id=b.id WHERE s.id=$1 FOR UPDATE OF b`,[id])).rows[0];
  if(!locked)return fail("Subscription not found.","ADMIN_SUBSCRIPTION_NOT_FOUND",404);
  const row=await load(client,id,true);
  if(!row)return fail("Subscription not found.","ADMIN_SUBSCRIPTION_NOT_FOUND",404);
  const target=input.action==="CANCEL"?"CANCELED":"EXPIRED";
  if(row.status===target){
   const replay=await client.query(`SELECT 1 FROM platform_audit_events WHERE business_id=$1 AND entity_id=$2 AND platform_user_id=$3
    AND event_type='SUBSCRIPTION_PERIOD_ENDED' AND reason=$4 AND payload->'evidence'=$5::jsonb`,[row.business_id,id,actor.id,reason,JSON.stringify(evidence)]);
   if(replay.rowCount===1)return {subscriptionId:id,status:target,applied:false};
  }
  if(row.updated_at.toISOString()!==input.subscriptionVersion||row.boundary_exact!==input.boundary)return fail("Subscription changed. Refresh before deciding.","ADMIN_PERIOD_END_STALE");
  const check=await review(client,row,true);
  if(check.decision!=="READY_FOR_DECISION"||check.action!==input.action)return fail("Resolve period-end review blockers first.","ADMIN_PERIOD_END_REVIEW_REQUIRED");
  await client.query(`UPDATE business_subscriptions SET status=$2,cancel_at_period_end=false,
   canceled_at=CASE WHEN $2='CANCELED' THEN clock_timestamp() ELSE canceled_at END,
   updated_at=GREATEST(clock_timestamp(),updated_at+interval '1 millisecond') WHERE id=$1`,[id,target]);
  await client.query(`INSERT INTO platform_audit_events(platform_user_id,business_id,event_type,entity_type,entity_id,reason,payload)
   VALUES($1,$2,'SUBSCRIPTION_PERIOD_ENDED','BUSINESS_SUBSCRIPTION',$3,$4,$5::jsonb)`,
   [actor.id,row.business_id,id,reason,JSON.stringify({evidence,previousStatus:row.status,nextStatus:target,openInvoiceCount:check.openInvoiceCount})]);
  return {subscriptionId:id,status:target,applied:true};
 });
}
