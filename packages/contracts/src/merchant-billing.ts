import {isSupportedCurrency} from "./currency-metadata.js";

export type MerchantBillingSubscriptionStatus =
  | "TRIALING" | "ACTIVE" | "PAST_DUE" | "PAUSED" | "CANCELED" | "EXPIRED";
export type MerchantBillingInvoiceStatus =
  | "DRAFT" | "OPEN" | "PARTIALLY_PAID" | "PAID" | "VOID" | "UNCOLLECTIBLE" | "REFUNDED";
export type MerchantBillingPaymentStatus =
  | "PENDING" | "SUCCEEDED" | "FAILED" | "REVERSED" | "REFUNDED" | "PARTIALLY_REFUNDED";

export interface MerchantBillingSubscription {
  id: string;
  planName: string;
  planCode: string;
  billingInterval: "MONTHLY" | "ANNUAL" | "CUSTOM";
  planAmountMinor: number;
  currencyCode: string;
  status: MerchantBillingSubscriptionStatus;
  currentPeriodStartsAt: string | null;
  currentPeriodEndsAt: string | null;
  trialEndsAt: string | null;
  cancelAtPeriodEnd: boolean;
}

export interface MerchantBillingInvoice {
  id: string;
  invoiceNumber: string;
  status: MerchantBillingInvoiceStatus;
  totalMinor: number;
  amountPaidMinor: number;
  /** Collectible balance only; void, refunded and uncollectible invoices are excluded. */
  outstandingMinor: number;
  currencyCode: string;
  issuedAt: string;
  dueAt: string;
  periodStart: string;
  periodEnd: string;
}

export interface MerchantBillingPayment {
  id: string;
  invoiceNumber: string;
  status: MerchantBillingPaymentStatus;
  provider: string;
  method: string;
  amountMinor: number;
  /** Completed refund total and net recorded collections for this payment. */
  refundedMinor: number;
  netCollectedMinor: number;
  pendingRefundCount: number;
  currencyCode: string;
  receivedAt: string;
  reconciledAt: string | null;
}

export interface MerchantBillingOverview {
  businessId: string;
  generatedAt: string;
  subscription: MerchantBillingSubscription | null;
  invoices: MerchantBillingInvoice[];
  payments: MerchantBillingPayment[];
  invoiceHistoryLimited: boolean;
  paymentHistoryLimited: boolean;
  paymentCollectionEnabled: boolean;
  notice: string;
}

/** Validate the complete scoped response before displaying monetary records. */
export function validMerchantBillingOverview(value:unknown,businessId:string):value is MerchantBillingOverview{
 if(!value||typeof value!=="object")return false;
 const o=value as MerchantBillingOverview;
 const text=(s:unknown):s is string=>typeof s==="string"&&s.trim().length>0;
 const date=(s:unknown)=>text(s)&&Number.isFinite(Date.parse(s));
 const optionalDate=(s:unknown)=>s===null||date(s);
 const amount=(n:unknown):n is number=>typeof n==="number"&&Number.isSafeInteger(n)&&n>=0;
 const currency=(s:unknown)=>text(s)&&isSupportedCurrency(s);
 if(o.businessId!==businessId||!date(o.generatedAt)||!text(o.notice)||typeof o.paymentCollectionEnabled!=="boolean"||
  typeof o.invoiceHistoryLimited!=="boolean"||typeof o.paymentHistoryLimited!=="boolean"||
  !Array.isArray(o.invoices)||o.invoices.length>20||!Array.isArray(o.payments)||o.payments.length>20)return false;
 const s=o.subscription;
 if(s!==null&&(!s||!text(s.id)||!text(s.planName)||!text(s.planCode)||!currency(s.currencyCode)||!amount(s.planAmountMinor)||
  !["MONTHLY","ANNUAL","CUSTOM"].includes(s.billingInterval)||!["TRIALING","ACTIVE","PAST_DUE","PAUSED","CANCELED","EXPIRED"].includes(s.status)||
  !optionalDate(s.currentPeriodStartsAt)||!optionalDate(s.currentPeriodEndsAt)||!optionalDate(s.trialEndsAt)||typeof s.cancelAtPeriodEnd!=="boolean"))return false;
 if(!o.invoices.every(i=>i&&text(i.id)&&text(i.invoiceNumber)&&currency(i.currencyCode)&&amount(i.totalMinor)&&amount(i.amountPaidMinor)&&i.amountPaidMinor<=i.totalMinor&&
  ["OPEN","PARTIALLY_PAID","PAID","VOID","UNCOLLECTIBLE","REFUNDED"].includes(i.status)&&
  i.outstandingMinor===(["OPEN","PARTIALLY_PAID"].includes(i.status)?i.totalMinor-i.amountPaidMinor:0)&&
  date(i.issuedAt)&&date(i.dueAt)&&date(i.periodStart)&&date(i.periodEnd)&&Date.parse(i.periodEnd)>Date.parse(i.periodStart)))return false;
 if(!o.payments.every(p=>p&&text(p.id)&&text(p.invoiceNumber)&&text(p.method)&&text(p.provider)&&currency(p.currencyCode)&&amount(p.amountMinor)&&
  ["PENDING","SUCCEEDED","FAILED","REVERSED","REFUNDED","PARTIALLY_REFUNDED"].includes(p.status)&&date(p.receivedAt)&&optionalDate(p.reconciledAt)&&
  amount(p.refundedMinor)&&amount(p.netCollectedMinor)&&amount(p.pendingRefundCount)&&p.refundedMinor<=p.amountMinor&&
  (p.status==="SUCCEEDED"?p.refundedMinor===0&&p.netCollectedMinor===p.amountMinor:
   p.status==="PARTIALLY_REFUNDED"?p.refundedMinor>0&&p.refundedMinor<p.amountMinor&&p.netCollectedMinor===p.amountMinor-p.refundedMinor:
   p.status==="REFUNDED"?p.refundedMinor===p.amountMinor&&p.netCollectedMinor===0:p.refundedMinor===0&&p.netCollectedMinor===0)))return false;
 return new Set(o.invoices.map(i=>i.id)).size===o.invoices.length&&new Set(o.payments.map(p=>p.id)).size===o.payments.length;
}
