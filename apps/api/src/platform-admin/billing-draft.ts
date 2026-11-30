import {getCurrencyMeta,parseMoneyInput} from "@tradeos/contracts";
import {withTransaction,type DatabasePool} from "../db.js";
import {PlatformAdminError,type PlatformAdminContext} from "./security.js";

const ROLES=new Set(["SUPER_ADMIN","PLATFORM_ADMIN","BILLING"]);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const reject=(message:string,code:string,status=409):never=>{throw new PlatformAdminError(message,status,code);};
type Input={requestId?:unknown;subscriptionVersion?:unknown;planVersion?:unknown;currencyCode?:unknown;subtotal?:unknown;tax?:unknown;dueDate?:unknown;reviewReference?:unknown;reason?:unknown};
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
   SELECT s.status,s.cancel_at_period_end,s.current_period_starts_at AS starts,s.current_period_ends_at AS ends,s.updated_at AS subscription_version,
    p.updated_at AS plan_version,p.id AS plan_id,p.currency_code,p.billing_interval,p.is_active,b.status AS business_status,clock_timestamp() AS checked_at,
    to_char(s.current_period_starts_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS starts_exact,
    to_char(s.current_period_ends_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS ends_exact
   FROM business_subscriptions s JOIN subscription_plans p ON p.id=s.plan_id JOIN businesses b ON b.id=s.business_id
   WHERE s.id=$1 AND s.business_id=$2 FOR UPDATE OF s,p
  `,[subscriptionId,businessId])).rows[0];
  if(!row)return reject("Subscription not found.","ADMIN_SUBSCRIPTION_NOT_FOUND",404);
  if(row.subscription_version.toISOString()!==subscriptionVersion||row.plan_version.toISOString()!==planVersion)
   return reject("Subscription or plan changed. Refresh and review again.","ADMIN_DRAFT_STALE");
  if(row.currency_code!==currency||row.business_status!=="ACTIVE"||row.status!=="ACTIVE"||row.cancel_at_period_end||
    !row.is_active||!["MONTHLY","ANNUAL"].includes(row.billing_interval)||!row.starts||!row.ends||row.starts>=row.ends||
    row.starts>row.checked_at||row.ends<=row.checked_at)
   return reject("Only an active current fixed billing period can be prepared.","ADMIN_DRAFT_PERIOD_REVIEW");
  const due=new Date(dueDate);
  if(due<=row.checked_at||due.getTime()-row.checked_at.getTime()>90*86400000)
   return reject("Choose a future due date within 90 days (UTC).","ADMIN_DRAFT_INPUT_INVALID",400);
  const payload={requestId,subscriptionId,planId:row.plan_id,subscriptionVersion,planVersion,currencyCode:currency,subtotalMinor:subtotal,taxMinor:tax,totalMinor:total,dueDate,reviewReference:reference,periodStart:row.starts_exact,periodEnd:row.ends_exact};
  const prior=(await client.query<{id:string;matches:boolean}>(`
   SELECT i.id,(i.business_id=$2 AND i.subscription_id=$3 AND i.status='DRAFT' AND EXISTS (
    SELECT 1 FROM platform_audit_events a WHERE a.entity_id=i.id::text AND a.business_id=$2 AND a.platform_user_id=$4
     AND a.event_type='SUBSCRIPTION_DRAFT_PREPARED' AND a.reason=$5 AND a.payload=$6::jsonb
   )) AS matches FROM subscription_invoices i WHERE i.id=$1
  `,[requestId,businessId,subscriptionId,actor.id,reason,JSON.stringify(payload)])).rows[0];
  if(prior){if(!prior.matches)return reject("This request conflicts with a recorded invoice. Refresh.","ADMIN_DRAFT_REPLAY_CONFLICT");return {invoiceId:prior.id,status:"DRAFT" as const,created:false};}
  const overlapping=await client.query(`SELECT 1 FROM subscription_invoices WHERE business_id=$1 AND status<>'VOID' AND period_start<$3 AND period_end>$2 LIMIT 1`,[businessId,row.starts_exact,row.ends_exact]);
  if(overlapping.rowCount)return reject("An invoice already overlaps this billing period.","ADMIN_DRAFT_PERIOD_OVERLAP");
  await client.query(`INSERT INTO subscription_invoices(id,business_id,subscription_id,invoice_number,currency_code,subtotal_minor,tax_minor,total_minor,amount_paid_minor,status,period_start,period_end,due_at)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,0,'DRAFT',$9,$10,$11)`,[requestId,businessId,subscriptionId,"DRAFT-"+requestId.toUpperCase(),currency,subtotal,tax,total,row.starts_exact,row.ends_exact,due]);
  await client.query(`INSERT INTO platform_audit_events(platform_user_id,business_id,event_type,entity_type,entity_id,reason,payload)
   VALUES($1,$2,'SUBSCRIPTION_DRAFT_PREPARED','SUBSCRIPTION_INVOICE',$3,$4,$5::jsonb)`,[actor.id,businessId,requestId,reason,JSON.stringify(payload)]);
  return {invoiceId:requestId,status:"DRAFT" as const,created:true};
 });
}
