import {isSupportedCurrency} from "@tradeos/contracts";
import {withTransaction,type DatabasePool} from "../db.js";
import {hasApprovedRenewalInvoice,inspectPeriodSettlement} from "./billing-renewal-review.js";
import {PlatformAdminError,type PlatformAdminContext} from "./security.js";

const ROLES=new Set(["SUPER_ADMIN","PLATFORM_ADMIN","BILLING"]);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=(message:string,code:string,status=409):never=>{throw new PlatformAdminError(message,status,code);};
type Input={subscriptionVersion?:unknown;planVersion?:unknown;currentInvoiceId?:unknown;nextInvoiceId?:unknown;currentInvoiceVersion?:unknown;nextInvoiceVersion?:unknown;reason?:unknown;confirmed?:unknown};
function version(v:unknown):string{
 if(typeof v!=="string"||!Number.isFinite(Date.parse(v))||new Date(v).toISOString()!==v)return fail("Refresh the reviewed renewal evidence.","ADMIN_RENEWAL_INPUT_INVALID",400);
 return v;
}
function invoiceId(v:unknown):string{
 if(typeof v!=="string"||!UUID.test(v))return fail("Valid invoice evidence required.","ADMIN_RENEWAL_INPUT_INVALID",400);
 return v.toLowerCase();
}
/** Explicitly advance one already settled, independently issued successor
 * period. All period and invoice evidence is rechecked under business,
 * subscription, plan and invoice locks. No payment or invoice is created. */
export async function activateSettledRenewal(pool:DatabasePool,actor:PlatformAdminContext,subscriptionId:string,input:Input){
 if(!ROLES.has(actor.role))return fail("Billing write permission required.","ADMIN_BILLING_WRITE_FORBIDDEN",403);
 if(!UUID.test(subscriptionId))return fail("Subscription not found.","ADMIN_SUBSCRIPTION_NOT_FOUND",404);
 subscriptionId=subscriptionId.toLowerCase();
 if(input.confirmed!==true||typeof input.reason!=="string"||!input.reason.trim()||input.reason.trim().length>500)return fail("Confirm renewal and provide a review reason.","ADMIN_RENEWAL_INPUT_INVALID",400);
 const reason=input.reason.trim();
 const context={subscriptionVersion:version(input.subscriptionVersion),planVersion:version(input.planVersion),
  currentInvoiceId:invoiceId(input.currentInvoiceId),nextInvoiceId:invoiceId(input.nextInvoiceId),
  currentInvoiceVersion:version(input.currentInvoiceVersion),nextInvoiceVersion:version(input.nextInvoiceVersion)};
 if(context.currentInvoiceId===context.nextInvoiceId)return fail("Distinct billing periods required.","ADMIN_RENEWAL_INPUT_INVALID",400);
 return withTransaction(pool,async client=>{
  const locked=(await client.query<{id:string}>(`SELECT b.id FROM businesses b JOIN business_subscriptions s ON s.business_id=b.id WHERE s.id=$1 FOR UPDATE OF b`,[subscriptionId])).rows[0];
  if(!locked)return fail("Subscription not found.","ADMIN_SUBSCRIPTION_NOT_FOUND",404);
  const row=(await client.query(`
   SELECT s.status,s.cancel_at_period_end,s.updated_at AS subscription_version,p.updated_at AS plan_version,p.id AS plan_id,
    p.currency_code,p.billing_interval,p.is_active,b.status AS business_status,
    s.current_period_starts_at AS starts,s.current_period_ends_at AS ends,clock_timestamp() AS checked_at,
    ((s.current_period_ends_at AT TIME ZONE 'UTC')+CASE p.billing_interval WHEN 'MONTHLY' THEN interval '1 month' WHEN 'ANNUAL' THEN interval '1 year' ELSE NULL END) AT TIME ZONE 'UTC' AS next_end,
    to_char(s.current_period_starts_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS starts_exact,
    to_char(s.current_period_ends_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS ends_exact,
    to_char((s.current_period_ends_at AT TIME ZONE 'UTC')+CASE p.billing_interval WHEN 'MONTHLY' THEN interval '1 month' WHEN 'ANNUAL' THEN interval '1 year' ELSE NULL END,'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS next_end_exact
   FROM business_subscriptions s JOIN subscription_plans p ON p.id=s.plan_id JOIN businesses b ON b.id=s.business_id
   WHERE s.id=$1 AND s.business_id=$2 FOR UPDATE OF s,p
  `,[subscriptionId,locked.id])).rows[0];
  if(!row)return fail("Subscription not found.","ADMIN_SUBSCRIPTION_NOT_FOUND",404);
  if(row.subscription_version.toISOString()!==context.subscriptionVersion||row.plan_version.toISOString()!==context.planVersion){
   const replay=await client.query(`SELECT 1 FROM platform_audit_events WHERE business_id=$1 AND entity_id=$2 AND platform_user_id=$3
    AND event_type='SUBSCRIPTION_RENEWED_FROM_SETTLEMENT' AND reason=$4 AND payload->'context'=$5::jsonb AND payload->>'periodStart'=$6 AND payload->>'periodEnd'=$7
   `,[locked.id,subscriptionId,actor.id,reason,JSON.stringify(context),row.starts_exact,row.ends_exact]);
   if(replay.rowCount===1&&row.status==="ACTIVE")return {subscriptionId,status:"ACTIVE",currentPeriodStart:row.starts_exact,currentPeriodEnd:row.ends_exact,applied:false};
   return fail("Subscription or plan changed. Refresh renewal review.","ADMIN_RENEWAL_STALE");
  }
  if(row.business_status!=="ACTIVE"||!["ACTIVE","PAST_DUE"].includes(row.status)||row.cancel_at_period_end||!row.is_active||
   !isSupportedCurrency(row.currency_code)||!row.starts||!row.ends||!row.next_end||row.starts>=row.ends||row.ends>row.checked_at||row.next_end<=row.checked_at)
   return fail("Only a due, nonexpired successor period may be activated.","ADMIN_RENEWAL_PERIOD_REVIEW");
  const scope={businessId:locked.id,subscriptionId,currency:row.currency_code};
  const current=await inspectPeriodSettlement(client,{...scope,start:row.starts_exact,end:row.ends_exact},true);
  const next=await inspectPeriodSettlement(client,{...scope,start:row.ends_exact,end:row.next_end_exact},true);
  if(current.status!=="SETTLED"||next.status!=="SETTLED"||current.invoiceId!==context.currentInvoiceId||next.invoiceId!==context.nextInvoiceId||
   current.invoiceVersion!==context.currentInvoiceVersion||next.invoiceVersion!==context.nextInvoiceVersion)
   return fail("Settlement evidence changed. Refresh and reconcile before renewing.","ADMIN_RENEWAL_SETTLEMENT_REVIEW");
  if(!await hasApprovedRenewalInvoice(client,{...scope,...context,planId:row.plan_id,start:row.ends_exact,end:row.next_end_exact}))
   return fail("Successor invoice lacks matching independent commercial approval.","ADMIN_RENEWAL_APPROVAL_REQUIRED");
  await client.query(`UPDATE business_subscriptions SET status='ACTIVE',current_period_starts_at=$2,current_period_ends_at=$3,
   updated_at=GREATEST(clock_timestamp(),updated_at+interval '1 millisecond') WHERE id=$1`,[subscriptionId,row.ends_exact,row.next_end_exact]);
  await client.query(`INSERT INTO platform_audit_events(platform_user_id,business_id,event_type,entity_type,entity_id,reason,payload)
   VALUES($1,$2,'SUBSCRIPTION_RENEWED_FROM_SETTLEMENT','BUSINESS_SUBSCRIPTION',$3,$4,$5::jsonb)`,
   [actor.id,locked.id,subscriptionId,reason,JSON.stringify({context,previousStatus:row.status,previousPeriodStart:row.starts_exact,previousPeriodEnd:row.ends_exact,periodStart:row.ends_exact,periodEnd:row.next_end_exact,currencyCode:row.currency_code})]);
  return {subscriptionId,status:"ACTIVE",currentPeriodStart:row.ends_exact,currentPeriodEnd:row.next_end_exact,applied:true};
 });
}
