import {validMerchantBillingOverview} from "@tradeos/contracts";
import type {
  MerchantBillingInvoice, MerchantBillingOverview,
  MerchantBillingPayment, MerchantBillingSubscription,
} from "@tradeos/contracts";
import {withTransaction,type DatabasePool} from "../db.js";
import { hubtelSubscriptionCollectionEnabled } from "./hubtel-collection.js";

type SubscriptionRow = {
  id: string; status: MerchantBillingSubscription["status"];
  plan_name: string; plan_code: string; billing_interval: MerchantBillingSubscription["billingInterval"];
  plan_amount_minor: string; currency_code: string;
  current_period_starts_at: Date | null; current_period_ends_at: Date | null;
  trial_ends_at: Date | null; cancel_at_period_end: boolean;
};
type InvoiceRow = {
  id: string; invoice_number: string; status: MerchantBillingInvoice["status"];
  total_minor: string; amount_paid_minor: string; currency_code: string;
  issued_at: Date; due_at: Date; period_start: Date; period_end: Date;
};
type PaymentRow = {
  id: string; invoice_number: string; status: MerchantBillingPayment["status"];
  provider: string; method: string; amount_minor: string; currency_code: string;
  received_at: Date; reconciled_at: Date | null; refunded_minor:string; pending_refunds:string; invalid_refunds:string; invoice_currency:string;
};

function safeMinor(value: string): number {
  const n = Number(value);
  if (!Number.isSafeInteger(n)) throw new Error("Billing amount exceeds safe integer range");
  return n;
}
function iso(value: Date | null): string | null { return value?.toISOString() ?? null; }

/** Read-only invoice and subscription history for one authorized tenant. */
export async function loadMerchantBillingOverview(
  pool: DatabasePool, businessId: string,
): Promise<MerchantBillingOverview> {
  return withTransaction(pool,async client=>{
  await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
  const clock=await client.query<{checked_at:Date}>("SELECT now() AS checked_at");
  const [subscriptions, invoices, payments] = await Promise.all([
    client.query<SubscriptionRow>(
      "SELECT s.id,s.status,p.name AS plan_name,p.code AS plan_code, " +
      "p.billing_interval,p.amount_minor::text AS plan_amount_minor, " +
      "p.currency_code,s.current_period_starts_at,s.current_period_ends_at, " +
      "s.trial_ends_at,s.cancel_at_period_end FROM business_subscriptions s " +
      "JOIN subscription_plans p ON p.id=s.plan_id WHERE s.business_id=$1 " +
      "ORDER BY CASE WHEN s.status IN ('TRIALING','ACTIVE','PAST_DUE','PAUSED') " +
      "THEN 0 ELSE 1 END,s.created_at DESC,s.id DESC LIMIT 1",
      [businessId],
    ),
    client.query<InvoiceRow>(
      "SELECT i.id,i.invoice_number,i.status,i.total_minor::text, " +
      "i.amount_paid_minor::text,i.currency_code,i.issued_at,i.due_at, " +
      "i.period_start,i.period_end FROM subscription_invoices i " +
      "WHERE i.business_id=$1 AND i.status<>'DRAFT' AND NOT(i.status='VOID' AND i.invoice_number LIKE 'DRAFT-%') ORDER BY i.issued_at DESC,i.id DESC LIMIT 21",
      [businessId],
    ),
    client.query<PaymentRow>(
      "SELECT pay.id,inv.invoice_number,pay.status,pay.provider,pay.method, " +
      "pay.amount_minor::text,pay.currency_code,pay.received_at,pay.reconciled_at,inv.currency_code AS invoice_currency, " +
      "rf.refunded_minor::text,rf.pending_refunds::text,rf.invalid_refunds::text " +
      "FROM subscription_payments pay JOIN subscription_invoices inv " +
      "ON inv.id=pay.invoice_id AND inv.business_id=pay.business_id " +
      "CROSS JOIN LATERAL (SELECT COALESCE(SUM(r.amount_minor) FILTER(WHERE r.status='SUCCEEDED'),0) AS refunded_minor, " +
      "COUNT(*) FILTER(WHERE r.status='REQUESTED') AS pending_refunds, " +
      "COUNT(*) FILTER(WHERE r.business_id<>pay.business_id OR r.currency_code<>pay.currency_code OR r.provider<>pay.provider OR (r.status='SUCCEEDED' AND r.completed_at IS NULL)) AS invalid_refunds " +
      "FROM subscription_payment_refunds r WHERE r.payment_id=pay.id) rf " +
      "WHERE pay.business_id=$1 AND inv.status<>'DRAFT' AND NOT(inv.status='VOID' AND inv.invoice_number LIKE 'DRAFT-%') ORDER BY pay.received_at DESC,pay.id DESC LIMIT 21",
      [businessId],
    ),
  ]);
  const s = subscriptions.rows[0];
  const subscription: MerchantBillingSubscription | null = s ? {
    id:s.id,planName:s.plan_name,planCode:s.plan_code,billingInterval:s.billing_interval,
    planAmountMinor:safeMinor(s.plan_amount_minor),currencyCode:s.currency_code,
    status:s.status,currentPeriodStartsAt:iso(s.current_period_starts_at),
    currentPeriodEndsAt:iso(s.current_period_ends_at),trialEndsAt:iso(s.trial_ends_at),
    cancelAtPeriodEnd:s.cancel_at_period_end,
  } : null;
  const overview:MerchantBillingOverview={
    businessId, generatedAt:clock.rows[0]!.checked_at.toISOString(),subscription,
    invoiceHistoryLimited:invoices.rows.length>20,
    paymentHistoryLimited:payments.rows.length>20,
    invoices:invoices.rows.slice(0,20).map((i)=>({
      id:i.id,invoiceNumber:i.invoice_number,status:i.status,
      totalMinor:safeMinor(i.total_minor),amountPaidMinor:safeMinor(i.amount_paid_minor),
      outstandingMinor:["OPEN","PARTIALLY_PAID"].includes(i.status)?safeMinor(i.total_minor)-safeMinor(i.amount_paid_minor):0,
      currencyCode:i.currency_code,issuedAt:i.issued_at.toISOString(),dueAt:i.due_at.toISOString(),
      periodStart:i.period_start.toISOString(),periodEnd:i.period_end.toISOString(),
    })),
    payments:payments.rows.slice(0,20).map((p)=>{
      if(safeMinor(p.invalid_refunds)!==0||p.invoice_currency!==p.currency_code)throw new Error("Payment/refund scope integrity check failed");
      const original=safeMinor(p.amount_minor),refundedMinor=safeMinor(p.refunded_minor);
      return {
      id:p.id,invoiceNumber:p.invoice_number,status:p.status,
      provider:p.provider,method:p.method,amountMinor:original,refundedMinor,
      netCollectedMinor:["SUCCEEDED","PARTIALLY_REFUNDED","REFUNDED"].includes(p.status)?original-refundedMinor:0,
      pendingRefundCount:safeMinor(p.pending_refunds),
      currencyCode:p.currency_code,receivedAt:p.received_at.toISOString(),
      reconciledAt:iso(p.reconciled_at),
    };}),
    paymentCollectionEnabled:hubtelSubscriptionCollectionEnabled(),
    notice:hubtelSubscriptionCollectionEnabled()
      ? "Hubtel checkout is available for open invoices. Payment is recorded only after independent provider verification."
      : "Online subscription checkout is not enabled yet. Invoice and payment history reflect recorded TradeOS billing data only.",
  };
  if(!validMerchantBillingOverview(overview,businessId))throw new Error("Billing response integrity check failed");
  return overview;
  });
}
