import {formatMoney,isSupportedCurrency,getCurrencyMeta} from "@tradeos/contracts";
import {withTransaction,type DatabasePool,type DatabaseClient} from "../db.js";
import {PlatformAdminError,type PlatformAdminContext} from "./security.js";

const ROLES=new Set(["SUPER_ADMIN","PLATFORM_ADMIN","BILLING"]);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type PeriodScope={businessId:string;subscriptionId:string;currency:string;start:string;end:string};
type PeriodStatus="MISSING"|"OVERLAP_REVIEW"|"UNISSUED"|"PENDING_REVIEW"|"UNSETTLED"|"INTEGRITY_REVIEW"|"SETTLED";
type PeriodEvidence={status:PeriodStatus;invoiceId:string|null;invoiceNumber:string|null;total:string|null;netCollected:string|null};
const empty=(status:PeriodStatus):PeriodEvidence=>({status,invoiceId:null,invoiceNumber:null,total:null,netCollected:null});

/** Reconcile a precise subscription period against scoped posted payments and
 * completed refunds. A PAID flag or checkout attempt alone is never enough.
 * No automatic renewal, charge or access change. */
export async function inspectPeriodSettlement(client:DatabaseClient,scope:PeriodScope,lock=false):Promise<PeriodEvidence>{
 const invoiceResult=await client.query<{
  id:string;invoice_number:string;subscription_id:string;currency_code:string;status:string;total_minor:string;amount_paid_minor:string;paid_at:Date|null;exact_period:boolean;
 }>(`
  SELECT id,invoice_number,subscription_id,currency_code,status,total_minor::text,amount_paid_minor::text,paid_at,
    (period_start=$2 AND period_end=$3) AS exact_period
  FROM subscription_invoices WHERE business_id=$1 AND status<>'VOID' AND period_start<$3 AND period_end>$2
  ORDER BY id LIMIT 2 ${lock?"FOR UPDATE":""}
 `,[scope.businessId,scope.start,scope.end]);
 if(!invoiceResult.rows.length)return empty("MISSING");
 if(invoiceResult.rows.length!==1||!invoiceResult.rows[0]!.exact_period||invoiceResult.rows[0]!.subscription_id!==scope.subscriptionId)return empty("OVERLAP_REVIEW");
 const invoice=invoiceResult.rows[0]!;
 const total=Number(invoice.total_minor),paid=Number(invoice.amount_paid_minor);
 const identified={invoiceId:invoice.id,invoiceNumber:invoice.invoice_number,total:null,netCollected:null};
 if(invoice.currency_code!==scope.currency||!isSupportedCurrency(scope.currency)||!Number.isSafeInteger(total)||total<=0||!Number.isSafeInteger(paid)||paid<0||paid>total)
  return {...identified,status:"INTEGRITY_REVIEW"};
 const result=await client.query<{gross:string;refunded:string;invalid:string;pending:string}>(`
 WITH reconciled AS (
  SELECT p.*,COALESCE(r.completed,0) AS refunded,COALESCE(r.invalid,0) AS invalid_refunds,COALESCE(r.pending,0) AS pending_refunds
  FROM subscription_payments p
  LEFT JOIN LATERAL (
   SELECT SUM(r.amount_minor) FILTER(WHERE r.status='SUCCEEDED') AS completed,
    COUNT(*) FILTER(WHERE r.business_id<>p.business_id OR r.currency_code<>p.currency_code OR r.provider<>p.provider OR
      (r.status='SUCCEEDED' AND (r.completed_at IS NULL OR NOT EXISTS (
        SELECT 1 FROM platform_audit_events a WHERE a.business_id=r.business_id AND a.entity_id=r.id::text
         AND a.entity_type='SUBSCRIPTION_PAYMENT_REFUND' AND a.event_type='SUBSCRIPTION_REFUND_RECORDED'
         AND a.payload->>'status'='SUCCEEDED' AND a.payload->>'amountMinor'=r.amount_minor::text
      )))) AS invalid,
    COUNT(*) FILTER(WHERE r.status='REQUESTED') AS pending
   FROM subscription_payment_refunds r WHERE r.payment_id=p.id
  ) r ON true
  WHERE p.invoice_id=$1
 )
 SELECT COALESCE(SUM(p.amount_minor) FILTER(WHERE p.status IN ('SUCCEEDED','PARTIALLY_REFUNDED','REFUNDED')),0)::text AS gross,
  COALESCE(SUM(p.refunded),0)::text AS refunded,
  COALESCE(SUM(p.invalid_refunds),0)::text AS refund_invalid,
  (COALESCE(SUM(p.invalid_refunds),0)+COUNT(*) FILTER(WHERE p.business_id<>$2 OR p.currency_code<>$3 OR
    p.refunded>p.amount_minor OR
    (p.status='SUCCEEDED' AND p.refunded<>0) OR
    (p.status='PARTIALLY_REFUNDED' AND (p.refunded<=0 OR p.refunded>=p.amount_minor)) OR
    (p.status='REFUNDED' AND p.refunded<>p.amount_minor) OR
    (p.status NOT IN ('SUCCEEDED','PARTIALLY_REFUNDED','REFUNDED') AND p.refunded<>0) OR
    (p.status IN ('SUCCEEDED','PARTIALLY_REFUNDED','REFUNDED') AND NOT EXISTS (
      SELECT 1 FROM platform_audit_events a WHERE a.business_id=p.business_id AND a.entity_id=p.id::text AND a.entity_type='SUBSCRIPTION_PAYMENT'
        AND ((a.event_type='SUBSCRIPTION_PAYMENT_RECORDED' AND a.payload->>'status'='SUCCEEDED' AND a.payload->>'amountMinor'=p.amount_minor::text)
         OR (a.event_type='SUBSCRIPTION_PAYMENT_RECONCILED' AND a.payload->'next'->>'status'='SUCCEEDED'))
    ))
  ))::text AS invalid,
  (COALESCE(SUM(p.pending_refunds),0)+COUNT(*) FILTER(WHERE p.status='PENDING')+
    (SELECT COUNT(*) FROM subscription_checkout_attempts WHERE invoice_id=$1 AND state IN ('PREPARED','READY','PENDING_VERIFICATION')))::text AS pending
 FROM reconciled p
 `,[invoice.id,scope.businessId,scope.currency]);
 const r=result.rows[0]!,gross=Number(r.gross),refund=Number(r.refunded),net=gross-refund;
 const evidence={...identified,total:formatMoney(total,scope.currency),netCollected:null};
 if(![gross,refund,net].every(Number.isSafeInteger)||gross<0||refund<0||net<0||net>total||net!==paid||Number(r.invalid)!==0)
  return {...evidence,status:"INTEGRITY_REVIEW"};
 const confirmed={...evidence,netCollected:formatMoney(net,scope.currency)};
 if(Number(r.pending)!==0)return {...confirmed,status:"PENDING_REVIEW"};
 if(invoice.status==="DRAFT")return {...confirmed,status:net===0?"UNISSUED":"INTEGRITY_REVIEW"};
 if(invoice.status==="PAID")return {...confirmed,status:net===total&&invoice.paid_at?"SETTLED":"INTEGRITY_REVIEW"};
 if(net===total)return {...confirmed,status:"INTEGRITY_REVIEW"};
 return {...confirmed,status:"UNSETTLED"};
}
export async function getRenewalReview(pool:DatabasePool,actor:PlatformAdminContext,subscriptionId:string){
 if(!ROLES.has(actor.role))throw new PlatformAdminError("Billing review permission required.",403,"ADMIN_BILLING_REVIEW_FORBIDDEN");
 if(!UUID.test(subscriptionId))throw new PlatformAdminError("Subscription not found.",404,"ADMIN_SUBSCRIPTION_NOT_FOUND");
 return withTransaction(pool,async client=>{
  await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
  const row=(await client.query(`
   SELECT s.id,s.business_id,s.status,b.name AS business_name,p.name AS plan_name,s.updated_at AS subscription_version,p.updated_at AS plan_version,s.cancel_at_period_end,s.current_period_starts_at AS starts,s.current_period_ends_at AS ends,
     p.currency_code,p.billing_interval,p.is_active,b.status AS business_status,now() AS checked_at,
     ((s.current_period_ends_at AT TIME ZONE 'UTC')+CASE p.billing_interval WHEN 'MONTHLY' THEN interval '1 month' WHEN 'ANNUAL' THEN interval '1 year' ELSE NULL END) AT TIME ZONE 'UTC' AS next_end,
     to_char(s.current_period_starts_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS starts_exact,
     to_char(s.current_period_ends_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS ends_exact,
     to_char((s.current_period_ends_at AT TIME ZONE 'UTC')+CASE p.billing_interval WHEN 'MONTHLY' THEN interval '1 month' WHEN 'ANNUAL' THEN interval '1 year' ELSE NULL END,'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS next_end_exact
   FROM business_subscriptions s JOIN businesses b ON b.id=s.business_id JOIN subscription_plans p ON p.id=s.plan_id WHERE s.id=$1
  `,[subscriptionId])).rows[0];
  if(!row)throw new PlatformAdminError("Subscription not found.",404,"ADMIN_SUBSCRIPTION_NOT_FOUND");
  const result={subscriptionId,checkedAt:row.checked_at.toISOString(),currentPeriodStart:row.starts?.toISOString()??null,currentPeriodEnd:row.ends?.toISOString()??null,nextPeriodEnd:row.next_end?.toISOString()??null,decision:"POLICY_REVIEW",current:empty("MISSING"),next:empty("MISSING")};
  if(row.cancel_at_period_end)return {...result,decision:"CANCELLATION_REVIEW"};
  if(row.business_status!=="ACTIVE"||!["ACTIVE","PAST_DUE"].includes(row.status)||!row.is_active||!isSupportedCurrency(row.currency_code)||!row.starts||!row.ends||!row.next_end||row.starts>=row.ends||row.ends>=row.next_end)return result;
  const scope={businessId:row.business_id,subscriptionId,currency:row.currency_code};
  const current=await inspectPeriodSettlement(client,{...scope,start:row.starts_exact,end:row.ends_exact});
  const next=await inspectPeriodSettlement(client,{...scope,start:row.ends_exact,end:row.next_end_exact});
  let decision="CURRENT_PERIOD_REVIEW";
  if(current.status==="SETTLED"){
   if(row.next_end<=row.checked_at)decision="MISSED_PERIOD_REVIEW";
   else if(next.status==="MISSING")decision=row.ends.getTime()-row.checked_at.getTime()>30*86400000?"NEXT_PERIOD_NOT_DUE":"NEXT_INVOICE_REQUIRED";
   else if(next.status!=="SETTLED")decision="NEXT_PERIOD_REVIEW";
   else if(row.ends>row.checked_at)decision="NEXT_PERIOD_SETTLED_EARLY";
   else decision="SETTLED_RENEWAL_REVIEW";
  }
  const draftContext=decision==="NEXT_INVOICE_REQUIRED"?{
   subscriptionId,businessName:row.business_name,planName:row.plan_name,
   periodStart:row.ends.toISOString(),periodEnd:row.next_end.toISOString(),
   subscriptionVersion:row.subscription_version.toISOString(),planVersion:row.plan_version.toISOString(),
   currentPlanPrice:{currencyCode:row.currency_code},currencySymbol:getCurrencyMeta(row.currency_code)?.symbol??row.currency_code
  }:null;
  return {...result,current,next,decision,draftContext};
 });
}
