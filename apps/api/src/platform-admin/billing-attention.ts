import type {DatabasePool} from "../db.js";
import {PlatformAdminError,type PlatformAdminContext} from "./security.js";

const ROLES=new Set(["SUPER_ADMIN","PLATFORM_ADMIN","BILLING"]);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIMIT=50;
type Row={id:string;business_name:string;plan_name:string;status:string;trial_end:Date|null;period_end:Date|null;cancel_at_period_end:boolean;checked_at:Date;
 trial_due:boolean;renewal_due:boolean;cancel_due:boolean;overdue:string;pending:string;refunded:string;current_draft:string};
function count(value:string){
 const n=Number(value);
 if(!Number.isSafeInteger(n)||n<0)throw new PlatformAdminError("Billing attention evidence could not be reconciled",409,"ADMIN_BILLING_ATTENTION_INTEGRITY");
 return n;
}
/** Bounded operational triage, not a settlement certification or scheduler
 * that mutates subscriptions. Keyset pagination avoids silently dropping
 * businesses beyond the first page. All evidence uses database time. */
export async function listBillingAttention(pool:DatabasePool,actor:PlatformAdminContext,after?:unknown){
 if(!ROLES.has(actor.role))throw new PlatformAdminError("Billing review permission required",403,"ADMIN_BILLING_REVIEW_FORBIDDEN");
 if(after!==undefined&&(typeof after!=="string"||!UUID.test(after)))throw new PlatformAdminError("Invalid attention queue cursor",400,"ADMIN_BILLING_CURSOR_INVALID");
 const result=await pool.query<Row>(`
 WITH clock AS (SELECT now() AS checked_at),
 candidates AS (
  SELECT s.id,b.name AS business_name,p.name AS plan_name,s.status,s.trial_ends_at AS trial_end,s.current_period_ends_at AS period_end,s.cancel_at_period_end,x.checked_at,
   COALESCE(s.status='TRIALING' AND s.trial_ends_at<=x.checked_at+interval '7 days',false) AS trial_due,
   COALESCE(s.status IN ('ACTIVE','PAST_DUE') AND NOT s.cancel_at_period_end AND s.current_period_ends_at<=x.checked_at+interval '7 days',false) AS renewal_due,
   COALESCE(s.cancel_at_period_end AND s.status IN ('ACTIVE','PAST_DUE','PAUSED','TRIALING') AND
    CASE WHEN s.status='TRIALING' THEN s.trial_ends_at ELSE s.current_period_ends_at END<=x.checked_at,false) AS cancel_due,
   i.overdue,i.refunded,i.current_draft,c.pending
  FROM business_subscriptions s JOIN businesses b ON b.id=s.business_id JOIN subscription_plans p ON p.id=s.plan_id CROSS JOIN clock x
  CROSS JOIN LATERAL (
   SELECT count(*) FILTER(WHERE i.status IN ('OPEN','PARTIALLY_PAID') AND i.due_at<=x.checked_at AND i.total_minor>i.amount_paid_minor) AS overdue,
    count(*) FILTER(WHERE i.status IN ('OPEN','PARTIALLY_PAID','REFUNDED') AND i.period_start<=x.checked_at AND i.period_end>x.checked_at AND EXISTS(
     SELECT 1 FROM subscription_payments pay JOIN subscription_payment_refunds ref ON ref.payment_id=pay.id AND ref.business_id=pay.business_id
      WHERE pay.invoice_id=i.id AND pay.business_id=i.business_id AND ref.status='SUCCEEDED'
    )) AS refunded,
    count(*) FILTER(WHERE i.status='DRAFT') AS current_draft
   FROM subscription_invoices i WHERE i.business_id=s.business_id AND i.subscription_id=s.id
  ) i
  CROSS JOIN LATERAL (
   SELECT count(*) AS pending FROM subscription_checkout_attempts a JOIN subscription_invoices i ON i.id=a.invoice_id AND i.business_id=a.business_id
    WHERE i.subscription_id=s.id AND i.business_id=s.business_id AND a.state IN ('PREPARED','READY','PENDING_VERIFICATION')
  ) c
  WHERE ($1::uuid IS NULL OR s.id>$1::uuid) AND b.status<>'CLOSED'
 )
 SELECT id,business_name,plan_name,status,trial_end,period_end,cancel_at_period_end,checked_at,trial_due,renewal_due,cancel_due,
  overdue::text,refunded::text,current_draft::text,pending::text
 FROM candidates WHERE trial_due OR renewal_due OR cancel_due OR overdue>0 OR refunded>0 OR current_draft>0 OR pending>0
 ORDER BY id LIMIT $2
 `,[after??null,LIMIT+1]);
 const rows=result.rows.slice(0,LIMIT);
 return {items:rows.map(r=>({subscriptionId:r.id,businessName:r.business_name,planName:r.plan_name,status:r.status,
  checkedAt:r.checked_at.toISOString(),trialEnd:r.trial_end?.toISOString()??null,periodEnd:r.period_end?.toISOString()??null,
  cancellationDue:r.cancel_due,trialReview:r.trial_due,renewalReview:r.renewal_due,
  overdueInvoiceCount:count(r.overdue),refundedCurrentInvoiceCount:count(r.refunded),draftCount:count(r.current_draft),pendingCheckoutCount:count(r.pending)})),
  nextCursor:result.rows.length>LIMIT?rows[rows.length-1]!.id:null};
}
