import {formatMoney,isSupportedCurrency} from "@tradeos/contracts";
import {inspectPeriodSettlement} from "./billing-renewal-review.js";
import {withTransaction,type DatabasePool} from "../db.js";
import {PlatformAdminError,type PlatformAdminContext} from "./security.js";

const ROLES=new Set(["SUPER_ADMIN","PLATFORM_ADMIN","BILLING"]);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=(message:string,code:string,status=409):never=>{throw new PlatformAdminError(message,status,code);};
function authorize(actor:PlatformAdminContext,id:string){
 if(!ROLES.has(actor.role))fail("Billing review permission required.","ADMIN_BILLING_WRITE_FORBIDDEN",403);
 if(!UUID.test(id))fail("Invoice not found.","ADMIN_INVOICE_NOT_FOUND",404);
}
const DRAFT_EVIDENCE_SQL=`
 SELECT platform_user_id,reason,payload FROM platform_audit_events
 WHERE business_id=$1 AND entity_id=$2 AND entity_type='SUBSCRIPTION_INVOICE'
   AND event_type='SUBSCRIPTION_DRAFT_PREPARED' ORDER BY occurred_at,id LIMIT 2
`;
type DraftEvidence={platform_user_id:string;reason:string;payload:Record<string,unknown>};
type InvoiceEvidence={id:string;business_id:string;subscription_id:string;currency_code:string;subtotal_minor:string;tax_minor:string;total_minor:string;amount_paid_minor:string;period_start:Date;period_end:Date;period_start_exact:string;period_end_exact:string;due_at:Date;updated_at:Date;status:string;invoice_number:string};
function validEvidence(i:InvoiceEvidence,a:DraftEvidence|undefined):boolean{
 if(!a||!a.platform_user_id||!a.payload||typeof a.payload.reviewReference!=="string"||!a.payload.reviewReference.trim())return false;
 const p=a.payload,subtotal=Number(i.subtotal_minor),tax=Number(i.tax_minor),total=Number(i.total_minor);
 return i.invoice_number==="DRAFT-"+i.id.toUpperCase()&&i.status==="DRAFT"&&i.amount_paid_minor==="0"&&
   isSupportedCurrency(i.currency_code)&&[subtotal,tax,total].every(Number.isSafeInteger)&&subtotal>0&&tax>=0&&subtotal+tax===total&&
   p.requestId===i.id&&p.subscriptionId===i.subscription_id&&p.currencyCode===i.currency_code&&
   p.subtotalMinor===subtotal&&p.taxMinor===tax&&p.totalMinor===total&&
   p.periodStart===i.period_start_exact&&p.periodEnd===i.period_end_exact&&typeof p.dueDate==="string"&&p.dueDate+"T00:00:00.000Z"===i.due_at.toISOString();
}
const FIELDS="id,business_id,subscription_id,currency_code,subtotal_minor::text,tax_minor::text,total_minor::text,amount_paid_minor::text,period_start,period_end,due_at,updated_at,status,invoice_number,to_char(period_start AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS period_start_exact,to_char(period_end AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS period_end_exact";
export async function getBillingDraftReview(pool:DatabasePool,actor:PlatformAdminContext,id:string){
 authorize(actor,id);id=id.toLowerCase();
 const i=(await pool.query<InvoiceEvidence>("SELECT "+FIELDS+" FROM subscription_invoices WHERE id=$1",[id])).rows[0];
 if(!i)return fail("Invoice not found.","ADMIN_INVOICE_NOT_FOUND",404);
 const a=(await pool.query<DraftEvidence>(DRAFT_EVIDENCE_SQL,[i.business_id,id])).rows;
 if(a.length!==1||!validEvidence(i,a[0]))return fail("Draft lacks matching preparation evidence.","ADMIN_DRAFT_EVIDENCE_INVALID");
 return {invoiceId:id,expectedUpdatedAt:i.updated_at.toISOString(),preparedByCurrentUser:a[0]!.platform_user_id===actor.id,
  pricingReference:a[0]!.payload.reviewReference,preparationReason:a[0]!.reason,
  periodStart:i.period_start.toISOString(),periodEnd:i.period_end.toISOString(),dueAt:i.due_at.toISOString(),
  subtotal:formatMoney(Number(i.subtotal_minor),i.currency_code),tax:formatMoney(Number(i.tax_minor),i.currency_code),total:formatMoney(Number(i.total_minor),i.currency_code)};
}
type DecisionInput={decision?:unknown;expectedUpdatedAt?:unknown;reason?:unknown;confirmed?:unknown};
/** Separate explicit approval; no payment, settlement, renewal or provider
 * request. The business lock serializes draft creation and issuance. */
export async function decideBillingDraft(pool:DatabasePool,actor:PlatformAdminContext,id:string,input:DecisionInput){
 authorize(actor,id);id=id.toLowerCase();
 const decision=input.decision;
 if((decision!=="ISSUE"&&decision!=="VOID")||input.confirmed!==true||typeof input.expectedUpdatedAt!=="string"||
  !Number.isFinite(Date.parse(input.expectedUpdatedAt))||typeof input.reason!=="string"||!input.reason.trim()||input.reason.trim().length>500)
  return fail("Confirm the decision and provide a review reason.","ADMIN_DRAFT_DECISION_INVALID",400);
 const reason=input.reason.trim(),version=input.expectedUpdatedAt;
 const eventType=decision==="ISSUE"?"SUBSCRIPTION_DRAFT_ISSUED":"SUBSCRIPTION_DRAFT_VOIDED";
 return withTransaction(pool,async client=>{
  const locked=(await client.query<{id:string}>(`SELECT b.id FROM businesses b JOIN subscription_invoices i ON i.business_id=b.id WHERE i.id=$1 FOR UPDATE OF b`,[id])).rows[0];
  if(!locked)return fail("Invoice not found.","ADMIN_INVOICE_NOT_FOUND",404);
  const i=(await client.query<InvoiceEvidence>("SELECT "+FIELDS+" FROM subscription_invoices WHERE id=$1 AND business_id=$2 FOR UPDATE",[id,locked.id])).rows[0];
  if(!i)return fail("Invoice not found.","ADMIN_INVOICE_NOT_FOUND",404);
  if(i.status!=="DRAFT"){
   const replay=await client.query(`SELECT 1 FROM platform_audit_events WHERE entity_id=$1 AND business_id=$2 AND platform_user_id=$3 AND event_type=$4 AND reason=$5 AND payload->>'expectedUpdatedAt'=$6`,[id,i.business_id,actor.id,eventType,reason,version]);
   if(replay.rowCount===1)return {invoiceId:id,status:i.status,applied:false};
   return fail("Invoice is no longer a draft.","ADMIN_DRAFT_STALE");
  }
  if(i.updated_at.toISOString()!==version)return fail("Draft changed. Refresh before deciding.","ADMIN_DRAFT_STALE");
  const evidence=(await client.query<DraftEvidence>(DRAFT_EVIDENCE_SQL,[i.business_id,id])).rows;
  if(evidence.length!==1||!validEvidence(i,evidence[0]))return fail("Draft lacks matching preparation evidence.","ADMIN_DRAFT_EVIDENCE_INVALID");
  const a=evidence[0]!;
  const periodKind=a.payload.periodKind??"CURRENT";
  if(periodKind!=="CURRENT"&&periodKind!=="NEXT"&&periodKind!=="TRIAL_FIRST")return fail("Invalid recorded billing period kind.","ADMIN_DRAFT_EVIDENCE_INVALID");
  if(decision==="ISSUE"){
   if(a.platform_user_id===actor.id)return fail("A different authorized billing reviewer must approve issuance.","ADMIN_DRAFT_SECOND_REVIEW_REQUIRED",403);
   const row=(await client.query(`
    SELECT b.status AS business_status,s.status,s.cancel_at_period_end,s.current_period_starts_at AS starts,(CASE WHEN s.status='TRIALING' THEN s.trial_ends_at ELSE s.current_period_ends_at END) AS ends,
     s.updated_at AS subscription_version,p.id AS plan_id,p.updated_at AS plan_version,p.currency_code,p.is_active,p.billing_interval,clock_timestamp() AS checked_at,
     to_char(s.current_period_starts_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS starts_exact,
     to_char((CASE WHEN s.status='TRIALING' THEN s.trial_ends_at ELSE s.current_period_ends_at END) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS ends_exact,
     (((CASE WHEN s.status='TRIALING' THEN s.trial_ends_at ELSE s.current_period_ends_at END) AT TIME ZONE 'UTC')+CASE p.billing_interval WHEN 'MONTHLY' THEN interval '1 month' WHEN 'ANNUAL' THEN interval '1 year' ELSE NULL END) AT TIME ZONE 'UTC' AS next_end,
     to_char(((CASE WHEN s.status='TRIALING' THEN s.trial_ends_at ELSE s.current_period_ends_at END) AT TIME ZONE 'UTC')+CASE p.billing_interval WHEN 'MONTHLY' THEN interval '1 month' WHEN 'ANNUAL' THEN interval '1 year' ELSE NULL END,'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS next_end_exact
    FROM business_subscriptions s JOIN businesses b ON b.id=s.business_id JOIN subscription_plans p ON p.id=s.plan_id
    WHERE s.id=$1 AND s.business_id=$2 FOR UPDATE OF s,p
   `,[i.subscription_id,i.business_id])).rows[0];
   if(!row||row.business_status!=="ACTIVE"||!["ACTIVE","PAST_DUE","TRIALING"].includes(row.status)||row.cancel_at_period_end||!row.is_active||
    !["MONTHLY","ANNUAL"].includes(row.billing_interval)||row.currency_code!==i.currency_code||
    row.plan_id!==a.payload.planId||row.subscription_version.toISOString()!==a.payload.subscriptionVersion||
    row.plan_version.toISOString()!==a.payload.planVersion||!row.ends||i.due_at<=row.checked_at)
    return fail("Subscription, price revision, period or due date changed. Void and prepare a new draft.","ADMIN_DRAFT_PERIOD_REVIEW");
   if(periodKind==="TRIAL_FIRST"){
    if(row.status!=="TRIALING"||row.starts||!row.next_end||row.next_end<=row.checked_at||row.ends.getTime()-row.checked_at.getTime()>30*86400000||
       row.ends_exact!==i.period_start_exact||row.next_end_exact!==i.period_end_exact||i.due_at>row.next_end||a.payload.priorInvoiceId!==null)
     return fail("Trial or first paid period changed. Void and prepare again.","ADMIN_TRIAL_PERIOD_REVIEW");
   }else if(!row.starts||row.starts>=row.ends||row.starts>row.checked_at||!["ACTIVE","PAST_DUE"].includes(row.status)){
    return fail("A valid current paid period is required.","ADMIN_DRAFT_PERIOD_REVIEW");
   }else if(periodKind==="CURRENT"){
    if(row.status!=="ACTIVE"||row.ends<=row.checked_at||row.starts_exact!==i.period_start_exact||row.ends_exact!==i.period_end_exact)
     return fail("Current period changed. Void and prepare again.","ADMIN_DRAFT_PERIOD_REVIEW");
   }else{
    if(!row.next_end||row.next_end<=row.checked_at||row.ends.getTime()-row.checked_at.getTime()>30*86400000||row.ends_exact!==i.period_start_exact||row.next_end_exact!==i.period_end_exact||i.due_at>row.next_end)
     return fail("Next period changed. Void and prepare again.","ADMIN_DRAFT_PERIOD_REVIEW");
    const prior=await inspectPeriodSettlement(client,{businessId:i.business_id,subscriptionId:i.subscription_id,currency:i.currency_code,start:row.starts_exact,end:row.ends_exact},true);
    if(prior.status!=="SETTLED"||prior.invoiceId!==a.payload.priorInvoiceId)
     return fail("Current period settlement changed. Review before issuing.","ADMIN_RENEWAL_CURRENT_UNSETTLED");
   }
   const overlap=await client.query("SELECT 1 FROM subscription_invoices WHERE business_id=$1 AND id<>$2 AND status<>'VOID' AND period_start<$4 AND period_end>$3 LIMIT 1",[i.business_id,id,i.period_start_exact,i.period_end_exact]);
   if(overlap.rowCount)return fail("Another invoice overlaps this period.","ADMIN_DRAFT_PERIOD_OVERLAP");
  }
  const activity=await client.query("SELECT 1 FROM subscription_payments WHERE invoice_id=$1 LIMIT 1",[id]);
  if(activity.rowCount)return fail("Unexpected payment activity on draft. Review required.","ADMIN_DRAFT_EVIDENCE_INVALID");
  const checkout=await client.query("SELECT 1 FROM subscription_checkout_attempts WHERE invoice_id=$1 LIMIT 1",[id]);
  if(checkout.rowCount)return fail("Unexpected checkout activity on draft. Review required.","ADMIN_DRAFT_EVIDENCE_INVALID");
  const next=decision==="ISSUE"?"OPEN":"VOID";
  await client.query(`UPDATE subscription_invoices SET status=$2,invoice_number=CASE WHEN $2='OPEN' THEN $3 ELSE invoice_number END,
   issued_at=CASE WHEN $2='OPEN' THEN now() ELSE issued_at END,updated_at=GREATEST(clock_timestamp(),updated_at+interval '1 millisecond') WHERE id=$1`,[id,next,"TOS-"+id.toUpperCase()]);
  await client.query(`INSERT INTO platform_audit_events(platform_user_id,business_id,event_type,entity_type,entity_id,reason,payload)
   VALUES($1,$2,$3,'SUBSCRIPTION_INVOICE',$4,$5,$6::jsonb)`,[actor.id,i.business_id,eventType,id,reason,JSON.stringify({expectedUpdatedAt:version,previousStatus:"DRAFT",nextStatus:next,totalMinor:Number(i.total_minor),currencyCode:i.currency_code,preparedBy:a.platform_user_id})]);
  return {invoiceId:id,status:next,applied:true};
 });
}
