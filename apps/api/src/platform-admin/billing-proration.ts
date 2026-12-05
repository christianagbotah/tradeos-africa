import {formatMoney,isSupportedCurrency} from "@tradeos/contracts";
import {withTransaction,type DatabasePool} from "../db.js";
import {inspectPeriodSettlement} from "./billing-renewal-review.js";
import {PlatformAdminError,type PlatformAdminContext} from "./security.js";

const ROLES=new Set(["SUPER_ADMIN","PLATFORM_ADMIN","BILLING"]);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Exact integer arithmetic; round each illustrative unused/remaining line
 * half up, then subtract. No currency conversion, tax or ledger mutation. */
export function calculateProration(oldMinor:number,newMinor:number,totalMicros:string,remainingMicros:string){
 if(![oldMinor,newMinor].every(n=>Number.isSafeInteger(n)&&n>=0)||!/^\d+$/.test(totalMicros)||!/^\d+$/.test(remainingMicros))
  throw new PlatformAdminError("Invalid proration evidence",409,"ADMIN_PRORATION_INTEGRITY");
 const total=BigInt(totalMicros),remaining=BigInt(remainingMicros);
 if(total<=0n||remaining<0n||remaining>total)throw new PlatformAdminError("Invalid proration interval",409,"ADMIN_PRORATION_INTEGRITY");
 const prorate=(n:number)=>Number((BigInt(n)*remaining*2n+total)/(2n*total));
 const creditMinor=prorate(oldMinor),chargeMinor=prorate(newMinor);
 return {creditMinor,chargeMinor,deltaMinor:chargeMinor-creditMinor};
}
export async function getPlanChangePreview(pool:DatabasePool,actor:PlatformAdminContext,subscriptionId:string,targetPlanId:unknown){
 if(!ROLES.has(actor.role))throw new PlatformAdminError("Billing review permission required",403,"ADMIN_BILLING_REVIEW_FORBIDDEN");
 if(!UUID.test(subscriptionId)||typeof targetPlanId!=="string"||!UUID.test(targetPlanId))throw new PlatformAdminError("Valid subscription and replacement plan required",400,"ADMIN_PRORATION_INPUT_INVALID");
 return withTransaction(pool,async client=>{
  await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
  const row=(await client.query(`
   SELECT s.id,s.business_id,s.plan_id,s.status,s.cancel_at_period_end,s.current_period_starts_at AS starts,s.current_period_ends_at AS ends,
    b.status AS business_status,cp.name AS current_name,cp.currency_code,cp.billing_interval,tp.id AS target_id,tp.name AS target_name,
    tp.currency_code AS target_currency,tp.billing_interval AS target_interval,tp.is_active AS target_active,tp.amount_minor::text AS target_minor,
    now() AS checked_at,
    to_char(s.current_period_starts_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS starts_exact,
    to_char(s.current_period_ends_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS ends_exact,
    (extract(epoch from (s.current_period_ends_at-s.current_period_starts_at))*1000000)::numeric(30,0)::text AS total_micros,
    (extract(epoch from (s.current_period_ends_at-now()))*1000000)::numeric(30,0)::text AS remaining_micros
   FROM business_subscriptions s JOIN businesses b ON b.id=s.business_id JOIN subscription_plans cp ON cp.id=s.plan_id
    JOIN subscription_plans tp ON tp.id=$2 WHERE s.id=$1
  `,[subscriptionId,targetPlanId])).rows[0];
  if(!row)throw new PlatformAdminError("Subscription or plan not found",404,"ADMIN_PRORATION_NOT_FOUND");
  const base={subscriptionId:row.id,targetPlanId:row.target_id,currentPlanName:row.current_name,targetPlanName:row.target_name,
   checkedAt:row.checked_at.toISOString(),periodStart:row.starts_exact??null,periodEnd:row.ends_exact??null,decision:"POLICY_REVIEW",invoiceNumber:null as string|null,estimate:null as null|{currencyCode:string;recordedSubtotalMinor:number;catalogSubtotalMinor:number;creditMinor:number;chargeMinor:number;deltaMinor:number;recordedSubtotal:string;catalogSubtotal:string;credit:string;charge:string;delta:string},method:"Elapsed UTC microseconds; each line rounded half up to the currency minor unit. Indicative subtotal only; no tax, discounts, charge, credit note or authorization."};
  if(row.plan_id===row.target_id||row.status!=="ACTIVE"||row.business_status!=="ACTIVE"||row.cancel_at_period_end||!row.target_active||
     !row.starts||!row.ends||row.starts>=row.ends||row.starts>row.checked_at||row.ends<=row.checked_at||
     !["MONTHLY","ANNUAL"].includes(row.billing_interval))return base;
  if(row.currency_code!==row.target_currency||row.billing_interval!==row.target_interval||!isSupportedCurrency(row.currency_code))return {...base,decision:"CURRENCY_OR_INTERVAL_REVIEW"};
  const evidence=await inspectPeriodSettlement(client,{businessId:row.business_id,subscriptionId:row.id,currency:row.currency_code,start:row.starts_exact,end:row.ends_exact});
  if(evidence.status!=="SETTLED"||!evidence.invoiceId)return {...base,decision:"CURRENT_SETTLEMENT_REVIEW",invoiceNumber:evidence.invoiceNumber};
  const invoice=(await client.query<{subtotal:string;tax:string;total:string;approved:boolean}>(`
   SELECT i.subtotal_minor::text AS subtotal,i.tax_minor::text AS tax,i.total_minor::text AS total,
    EXISTS(SELECT 1 FROM platform_audit_events a JOIN platform_audit_events z
     ON z.business_id=a.business_id AND z.entity_id=a.entity_id AND z.entity_type='SUBSCRIPTION_INVOICE' AND z.event_type='SUBSCRIPTION_DRAFT_ISSUED'
     WHERE a.business_id=i.business_id AND a.entity_id=i.id::text AND a.entity_type='SUBSCRIPTION_INVOICE' AND a.event_type='SUBSCRIPTION_DRAFT_PREPARED'
     AND a.platform_user_id IS NOT NULL AND z.platform_user_id IS NOT NULL AND a.platform_user_id<>z.platform_user_id
     AND a.payload->>'planId'=$2 AND a.payload->>'subtotalMinor'=i.subtotal_minor::text AND a.payload->>'taxMinor'=i.tax_minor::text
     AND a.payload->>'totalMinor'=i.total_minor::text AND a.payload->>'currencyCode'=i.currency_code
     AND a.payload->>'periodStart'=$3 AND a.payload->>'periodEnd'=$4 AND z.payload->>'preparedBy'=a.platform_user_id::text
     AND z.payload->>'totalMinor'=i.total_minor::text AND z.payload->>'currencyCode'=i.currency_code) AS approved
   FROM subscription_invoices i WHERE i.id=$1
  `,[evidence.invoiceId,row.plan_id,row.starts_exact,row.ends_exact])).rows[0];
  if(!invoice?.approved)return {...base,decision:"HISTORICAL_PRICE_REVIEW",invoiceNumber:evidence.invoiceNumber};
  const old=Number(invoice.subtotal),target=Number(row.target_minor),tax=Number(invoice.tax),total=Number(invoice.total);
  if(![old,target,tax,total].every(n=>Number.isSafeInteger(n)&&n>=0)||old+tax!==total)return {...base,decision:"PRICE_INTEGRITY_REVIEW"};
  const result=calculateProration(old,target,row.total_micros,row.remaining_micros);
  const money=(n:number)=>formatMoney(n,row.currency_code);
  return {...base,decision:"INDICATIVE_PREVIEW",invoiceNumber:evidence.invoiceNumber,estimate:{currencyCode:row.currency_code,recordedSubtotalMinor:old,catalogSubtotalMinor:target,...result,recordedSubtotal:money(old),catalogSubtotal:money(target),credit:money(result.creditMinor),charge:money(result.chargeMinor),delta:money(result.deltaMinor)}};
 });
}
