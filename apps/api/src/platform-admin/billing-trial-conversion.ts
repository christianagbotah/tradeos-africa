import {getCurrencyMeta,isSupportedCurrency} from "@tradeos/contracts";
import {withTransaction,type DatabasePool,type DatabaseClient} from "../db.js";
import {hasApprovedRenewalInvoice,inspectPeriodSettlement} from "./billing-renewal-review.js";
import {PlatformAdminError,type PlatformAdminContext} from "./security.js";

const ROLES=new Set(["SUPER_ADMIN","PLATFORM_ADMIN","BILLING"]);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=(message:string,code:string,status=409):never=>{throw new PlatformAdminError(message,status,code);};
function authorize(actor:PlatformAdminContext,id:string){
 if(!ROLES.has(actor.role))fail("Billing review permission required.","ADMIN_BILLING_WRITE_FORBIDDEN",403);
 if(!UUID.test(id))fail("Subscription not found.","ADMIN_SUBSCRIPTION_NOT_FOUND",404);
}
async function load(client:DatabaseClient,id:string,lock=false){
 return (await client.query(`
 SELECT s.id,s.business_id,s.status,s.cancel_at_period_end,s.current_period_starts_at,s.current_period_ends_at,
  s.trial_ends_at AS starts,s.updated_at AS subscription_version,p.updated_at AS plan_version,p.id AS plan_id,
  p.currency_code,p.is_active,p.billing_interval,b.status AS business_status,b.name AS business_name,p.name AS plan_name,
  clock_timestamp() AS checked_at,
  ((s.trial_ends_at AT TIME ZONE 'UTC')+CASE p.billing_interval WHEN 'MONTHLY' THEN interval '1 month' WHEN 'ANNUAL' THEN interval '1 year' ELSE NULL END) AT TIME ZONE 'UTC' AS ends,
  to_char(s.trial_ends_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS starts_exact,
  to_char((s.trial_ends_at AT TIME ZONE 'UTC')+CASE p.billing_interval WHEN 'MONTHLY' THEN interval '1 month' WHEN 'ANNUAL' THEN interval '1 year' ELSE NULL END,'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS ends_exact
 FROM business_subscriptions s JOIN businesses b ON b.id=s.business_id JOIN subscription_plans p ON p.id=s.plan_id
 WHERE s.id=$1 ${lock?"FOR UPDATE OF s,p":""}
 `,[id])).rows[0];
}
async function review(client:DatabaseClient,row:any,lock=false){
 const result={subscriptionId:row.id,decision:"POLICY_REVIEW",periodStart:row.starts_exact??null,periodEnd:row.ends_exact??null,invoice:null as Awaited<ReturnType<typeof inspectPeriodSettlement>>|null,draftContext:null as null|Record<string,unknown>,activationContext:null as null|Record<string,unknown>};
 if(row.status!=="TRIALING"||row.current_period_starts_at||row.current_period_ends_at||row.cancel_at_period_end||row.business_status!=="ACTIVE"||
   !row.is_active||!isSupportedCurrency(row.currency_code)||!row.starts||!row.ends||row.ends<=row.checked_at)return result;
 if(row.starts.getTime()-row.checked_at.getTime()>30*86400000)return {...result,decision:"FIRST_PERIOD_NOT_DUE"};
 const scope={businessId:row.business_id,subscriptionId:row.id,currency:row.currency_code,start:row.starts_exact,end:row.ends_exact};
 const invoice=await inspectPeriodSettlement(client,scope,lock);
 const versions={subscriptionVersion:row.subscription_version.toISOString(),planVersion:row.plan_version.toISOString()};
 if(invoice.status==="MISSING")return {...result,invoice,decision:"FIRST_INVOICE_REQUIRED",draftContext:{...versions,subscriptionId:row.id,businessName:row.business_name,planName:row.plan_name,periodStart:row.starts_exact,periodEnd:row.ends_exact,currentPlanPrice:{currencyCode:row.currency_code},currencySymbol:getCurrencyMeta(row.currency_code)?.symbol??row.currency_code}};
 if(invoice.status!=="SETTLED"||!invoice.invoiceId||!invoice.invoiceVersion)return {...result,invoice,decision:"FIRST_INVOICE_REVIEW"};
 const approved=await hasApprovedRenewalInvoice(client,{...scope,...versions,planId:row.plan_id,currentInvoiceId:null,nextInvoiceId:invoice.invoiceId,periodKind:"TRIAL_FIRST"});
 if(!approved)return {...result,invoice,decision:"FIRST_INVOICE_APPROVAL_REVIEW"};
 if(row.starts>row.checked_at)return {...result,invoice,decision:"SETTLED_BEFORE_TRIAL_END"};
 return {...result,invoice,decision:"READY_FOR_ACTIVATION",activationContext:{...versions,invoiceId:invoice.invoiceId,invoiceVersion:invoice.invoiceVersion}};
}
export async function getTrialConversionReview(pool:DatabasePool,actor:PlatformAdminContext,id:string){
 authorize(actor,id);
 return withTransaction(pool,async client=>{
  await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
  const row=await load(client,id);
  if(!row)return fail("Subscription not found.","ADMIN_SUBSCRIPTION_NOT_FOUND",404);
  return review(client,row);
 });
}
type Input={subscriptionVersion?:unknown;planVersion?:unknown;invoiceId?:unknown;invoiceVersion?:unknown;reason?:unknown;confirmed?:unknown};
export async function activatePaidTrial(pool:DatabasePool,actor:PlatformAdminContext,id:string,input:Input){
 authorize(actor,id);id=id.toLowerCase();
 if(input.confirmed!==true||typeof input.reason!=="string"||!input.reason.trim()||input.reason.trim().length>500||typeof input.invoiceId!=="string"||!UUID.test(input.invoiceId)||
  ![input.subscriptionVersion,input.planVersion,input.invoiceVersion].every(v=>typeof v==="string"&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v))
  return fail("Confirm reviewed settlement and provide a reason.","ADMIN_TRIAL_ACTIVATION_INVALID",400);
 const reason=input.reason.trim();
 const context={subscriptionVersion:input.subscriptionVersion,planVersion:input.planVersion,invoiceId:input.invoiceId.toLowerCase(),invoiceVersion:input.invoiceVersion};
 return withTransaction(pool,async client=>{
  const locked=(await client.query<{id:string}>(`SELECT b.id FROM businesses b JOIN business_subscriptions s ON s.business_id=b.id WHERE s.id=$1 FOR UPDATE OF b`,[id])).rows[0];
  if(!locked)return fail("Subscription not found.","ADMIN_SUBSCRIPTION_NOT_FOUND",404);
  const row=await load(client,id,true);
  if(!row)return fail("Subscription not found.","ADMIN_SUBSCRIPTION_NOT_FOUND",404);
  if(row.status==="ACTIVE"){
   const replay=await client.query(`SELECT 1 FROM platform_audit_events a JOIN business_subscriptions s ON s.id=$2::uuid
    WHERE a.business_id=$1 AND a.entity_id=$2::text AND a.platform_user_id=$3 AND a.event_type='SUBSCRIPTION_TRIAL_CONVERTED_FROM_SETTLEMENT'
      AND a.reason=$4 AND a.payload->'context'=$5::jsonb
      AND (a.payload->>'periodStart')::timestamptz=s.current_period_starts_at AND (a.payload->>'periodEnd')::timestamptz=s.current_period_ends_at
   `,[locked.id,id,actor.id,reason,JSON.stringify(context)]);
   if(replay.rowCount===1)return {subscriptionId:id,status:"ACTIVE",applied:false};
  }
  const evidence=await review(client,row,true);
  if(evidence.decision!=="READY_FOR_ACTIVATION"||!evidence.activationContext||(["subscriptionVersion","planVersion","invoiceId","invoiceVersion"] as const).some(k=>context[k]!==evidence.activationContext![k]))
   return fail("Trial, approval or settlement changed. Refresh the review.","ADMIN_TRIAL_ACTIVATION_REVIEW_REQUIRED");
  await client.query(`UPDATE business_subscriptions SET status='ACTIVE',current_period_starts_at=$2,current_period_ends_at=$3,
   updated_at=GREATEST(clock_timestamp(),updated_at+interval '1 millisecond') WHERE id=$1`,[id,row.starts_exact,row.ends_exact]);
  await client.query(`INSERT INTO platform_audit_events(platform_user_id,business_id,event_type,entity_type,entity_id,reason,payload)
   VALUES($1,$2,'SUBSCRIPTION_TRIAL_CONVERTED_FROM_SETTLEMENT','BUSINESS_SUBSCRIPTION',$3,$4,$5::jsonb)`,
   [actor.id,locked.id,id,reason,JSON.stringify({context,periodStart:row.starts_exact,periodEnd:row.ends_exact,currencyCode:row.currency_code})]);
  return {subscriptionId:id,status:"ACTIVE",applied:true};
 });
}
