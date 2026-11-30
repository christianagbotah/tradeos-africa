import {getCurrencyMeta,parseMoneyInput} from "@tradeos/contracts";
import {inspectPeriodSettlement} from "./billing-renewal-review.js";
import {withTransaction,type DatabasePool} from "../db.js";
import {PlatformAdminError,type PlatformAdminContext} from "./security.js";

const ROLES=new Set(["SUPER_ADMIN","PLATFORM_ADMIN","BILLING"]);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const reject=(message:string,code:string,status=409):never=>{throw new PlatformAdminError(message,status,code);};
type Input={periodKind?:unknown;requestId?:unknown;subscriptionVersion?:unknown;planVersion?:unknown;currencyCode?:unknown;subtotal?:unknown;tax?:unknown;dueDate?:unknown;reviewReference?:unknown;reason?:unknown};
function text(v:unknown,label:string):string{
 if(typeof v!=="string"||!v.trim()||v.trim().length>500)return reject(label+" is required (maximum 500 characters).","ADMIN_DRAFT_INPUT_INVALID",400);
 return v.trim();
}
function money(v:unknown,currency:string):number{
 if(typeof v!=="string"||v.length>32||!/^\d+(?:\.\d+)?$/.test(v))return reject("Enter exact nonnegative decimal amounts.","ADMIN_DRAFT_AMOUNT_INVALID",400);
 const result=parseMoneyInput(v,currency);
 if(result===null||result<0)return reject("Invalid currency precision or amount.","ADMIN_DRAFT_AMOUNT_INVALID",400);
 return result;
}
/** Prepare a non-collectible internal draft only. No assumed historical price,
 * automatic tax, payment, renewal, entitlement or notification. The business
 * row serializes all draft preparation for overlapping periods. */
export async function prepareBillingDraft(pool:DatabasePool,actor:PlatformAdminContext,subscriptionId:string,input:Input){
 if(!ROLES.has(actor.role))return reject("Billing write permission required.","ADMIN_BILLING_WRITE_FORBIDDEN",403);
 if(!UUID.test(subscriptionId)||typeof input.requestId!=="string"||!UUID.test(input.requestId))
  return reject("Valid subscription and request identifiers required.","ADMIN_DRAFT_INPUT_INVALID",400);
 const requestId=input.requestId.toLowerCase();
 subscriptionId=subscriptionId.toLowerCase();
 const periodKind=input.periodKind??"CURRENT";
 if(periodKind!=="CURRENT"&&periodKind!=="NEXT"&&periodKind!=="TRIAL_FIRST")return reject("Invalid billing period kind.","ADMIN_DRAFT_INPUT_INVALID",400);
 const currency=text(input.currencyCode,"Currency").toUpperCase();
 if(!getCurrencyMeta(currency))return reject("Unsupported billing currency.","ADMIN_DRAFT_AMOUNT_INVALID",400);
 const subtotal=money(input.subtotal,currency),tax=money(input.tax,currency),total=subtotal+tax;
 if(!Number.isSafeInteger(total)||subtotal<=0)return reject("A positive reviewed subtotal and safe total are required.","ADMIN_DRAFT_AMOUNT_INVALID",400);
 const reason=text(input.reason,"Reason"),reference=text(input.reviewReference,"Approved pricing and tax reference");
 const subscriptionVersion=text(input.subscriptionVersion,"Subscription revision"),planVersion=text(input.planVersion,"Plan revision");
 const dueDate=text(input.dueDate,"Due date");
 if(!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)||!Number.isFinite(Date.parse(dueDate))||new Date(dueDate).toISOString().slice(0,10)!==dueDate)
  return reject("Valid due date required.","ADMIN_DRAFT_INPUT_INVALID",400);
 return withTransaction(pool,async client=>{
  const locked=await client.query<{id:string}>(`SELECT b.id FROM businesses b JOIN business_subscriptions s ON s.business_id=b.id WHERE s.id=$1 FOR UPDATE OF b`,[subscriptionId]);
  const businessId=locked.rows[0]?.id;
  if(!businessId)return reject("Subscription not found.","ADMIN_SUBSCRIPTION_NOT_FOUND",404);
  const row=(await client.query(`
   SELECT s.status,s.cancel_at_period_end,s.current_period_starts_at AS starts,(CASE WHEN s.status='TRIALING' THEN s.trial_ends_at ELSE s.current_period_ends_at END) AS ends,s.updated_at AS subscription_version,
    p.updated_at AS plan_version,p.id AS plan_id,p.currency_code,p.billing_interval,p.is_active,b.status AS business_status,clock_timestamp() AS checked_at,
    to_char(s.current_period_starts_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS starts_exact,
    to_char((CASE WHEN s.status='TRIALING' THEN s.trial_ends_at ELSE s.current_period_ends_at END) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS ends_exact,
    (((CASE WHEN s.status='TRIALING' THEN s.trial_ends_at ELSE s.current_period_ends_at END) AT TIME ZONE 'UTC')+CASE p.billing_interval WHEN 'MONTHLY' THEN interval '1 month' WHEN 'ANNUAL' THEN interval '1 year' ELSE NULL END) AT TIME ZONE 'UTC' AS next_end,
    to_char(((CASE WHEN s.status='TRIALING' THEN s.trial_ends_at ELSE s.current_period_ends_at END) AT TIME ZONE 'UTC')+CASE p.billing_interval WHEN 'MONTHLY' THEN interval '1 month' WHEN 'ANNUAL' THEN interval '1 year' ELSE NULL END,'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS next_end_exact
   FROM business_subscriptions s JOIN subscription_plans p ON p.id=s.plan_id JOIN businesses b ON b.id=s.business_id
   WHERE s.id=$1 AND s.business_id=$2 FOR UPDATE OF s,p
  `,[subscriptionId,businessId])).rows[0];
  if(!row)return reject("Subscription not found.","ADMIN_SUBSCRIPTION_NOT_FOUND",404);
  if(row.subscription_version.toISOString()!==subscriptionVersion||row.plan_version.toISOString()!==planVersion)
   return reject("Subscription or plan changed. Refresh and review again.","ADMIN_DRAFT_STALE");
  if(row.currency_code!==currency||row.business_status!=="ACTIVE"||!["ACTIVE","PAST_DUE","TRIALING"].includes(row.status)||row.cancel_at_period_end||
    !row.is_active||!["MONTHLY","ANNUAL"].includes(row.billing_interval)||!row.ends)
   return reject("Only an active fixed billing period can be prepared.","ADMIN_DRAFT_PERIOD_REVIEW");
  let periodStart=row.starts_exact,periodEnd=row.ends_exact,priorInvoiceId:string|null=null;
  if(periodKind==="TRIAL_FIRST"){
   if(row.status!=="TRIALING"||row.starts||!row.next_end||row.next_end<=row.checked_at||row.ends.getTime()-row.checked_at.getTime()>30*86400000)
    return reject("The first paid period must follow an eligible trial ending within 30 days or recently ended.","ADMIN_TRIAL_PERIOD_REVIEW");
   periodStart=row.ends_exact;periodEnd=row.next_end_exact;
  }else if(!row.starts||row.starts>=row.ends||row.starts>row.checked_at||!["ACTIVE","PAST_DUE"].includes(row.status)){
   return reject("A valid current paid period is required.","ADMIN_DRAFT_PERIOD_REVIEW");
  }else if(periodKind==="CURRENT"){
   if(row.status!=="ACTIVE"||row.ends<=row.checked_at)return reject("The current period is not active.","ADMIN_DRAFT_PERIOD_REVIEW");
  }else{
   if(!row.next_end||row.next_end<=row.checked_at||row.ends.getTime()-row.checked_at.getTime()>30*86400000)
    return reject("Next-period preparation is limited to 30 days before the current period ends and a single nonexpired successor.","ADMIN_DRAFT_PERIOD_REVIEW");
   const prior=await inspectPeriodSettlement(client,{businessId,subscriptionId,currency,start:row.starts_exact,end:row.ends_exact},true);
   if(prior.status!=="SETTLED"||!prior.invoiceId)return reject("Reconcile the current billing period before preparing the next one.","ADMIN_RENEWAL_CURRENT_UNSETTLED");
   periodStart=row.ends_exact;periodEnd=row.next_end_exact;priorInvoiceId=prior.invoiceId;
  }
  const due=new Date(dueDate);
  if(due<=row.checked_at||due.getTime()-row.checked_at.getTime()>90*86400000||(periodKind!=="CURRENT"&&due>row.next_end))
   return reject("Choose a future due date within 90 days (UTC).","ADMIN_DRAFT_INPUT_INVALID",400);
  const payload={requestId,subscriptionId,planId:row.plan_id,subscriptionVersion,planVersion,currencyCode:currency,subtotalMinor:subtotal,taxMinor:tax,totalMinor:total,dueDate,reviewReference:reference,periodKind,priorInvoiceId,periodStart,periodEnd};
  const prior=(await client.query<{id:string;matches:boolean}>(`
   SELECT i.id,(i.business_id=$2 AND i.subscription_id=$3 AND i.status='DRAFT' AND EXISTS (
    SELECT 1 FROM platform_audit_events a WHERE a.entity_id=i.id::text AND a.business_id=$2 AND a.platform_user_id=$4
     AND a.event_type='SUBSCRIPTION_DRAFT_PREPARED' AND a.reason=$5 AND a.payload=$6::jsonb
   )) AS matches FROM subscription_invoices i WHERE i.id=$1
  `,[requestId,businessId,subscriptionId,actor.id,reason,JSON.stringify(payload)])).rows[0];
  if(prior){if(!prior.matches)return reject("This request conflicts with a recorded invoice. Refresh.","ADMIN_DRAFT_REPLAY_CONFLICT");return {invoiceId:prior.id,status:"DRAFT" as const,created:false};}
  const overlapping=await client.query(`SELECT 1 FROM subscription_invoices WHERE business_id=$1 AND status<>'VOID' AND period_start<$3 AND period_end>$2 LIMIT 1`,[businessId,periodStart,periodEnd]);
  if(overlapping.rowCount)return reject("An invoice already overlaps this billing period.","ADMIN_DRAFT_PERIOD_OVERLAP");
  await client.query(`INSERT INTO subscription_invoices(id,business_id,subscription_id,invoice_number,currency_code,subtotal_minor,tax_minor,total_minor,amount_paid_minor,status,period_start,period_end,due_at)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,0,'DRAFT',$9,$10,$11)`,[requestId,businessId,subscriptionId,"DRAFT-"+requestId.toUpperCase(),currency,subtotal,tax,total,periodStart,periodEnd,due]);
  await client.query(`INSERT INTO platform_audit_events(platform_user_id,business_id,event_type,entity_type,entity_id,reason,payload)
   VALUES($1,$2,'SUBSCRIPTION_DRAFT_PREPARED','SUBSCRIPTION_INVOICE',$3,$4,$5::jsonb)`,[actor.id,businessId,requestId,reason,JSON.stringify(payload)]);
  return {invoiceId:requestId,status:"DRAFT" as const,created:true};
 });
}
