import {describe,expect,it} from "vitest";
import {validMerchantBillingOverview} from "@tradeos/contracts";
const invoice={id:"invoice",invoiceNumber:"TOS-1",status:"PARTIALLY_PAID",totalMinor:1234,amountPaidMinor:234,outstandingMinor:1000,currencyCode:"TND",issuedAt:"2026-11-01T00:00:00Z",dueAt:"2026-11-07T00:00:00Z",periodStart:"2026-11-01T00:00:00Z",periodEnd:"2026-12-01T00:00:00Z"};
const o={businessId:"business",generatedAt:"2026-11-30T00:00:00Z",subscription:null,invoices:[invoice],payments:[],invoiceHistoryLimited:false,paymentHistoryLimited:false,paymentCollectionEnabled:false,notice:"Recorded invoices"};
describe("Shared merchant billing response evidence",()=>{
 it("requires scoped supported-currency integer amounts and collectible status semantics",()=>{
  expect(validMerchantBillingOverview(o,"business")).toBe(true);
  expect(validMerchantBillingOverview(o,"other")).toBe(false);
  for(const patch of [{currencyCode:"XXX"},{amountPaidMinor:2000},{totalMinor:NaN},{outstandingMinor:1},{status:"DRAFT"},{periodEnd:invoice.periodStart}])expect(validMerchantBillingOverview({...o,invoices:[{...invoice,...patch}]},"business")).toBe(false);
  expect(validMerchantBillingOverview({...o,invoices:[{...invoice,status:"REFUNDED",amountPaidMinor:0,outstandingMinor:0}]},"business")).toBe(true);
  expect(validMerchantBillingOverview({...o,invoices:[invoice,invoice]},"business")).toBe(false);
 });
});

describe("Refund evidence",()=>{
 it("validates completed and pending refunds independently",()=>{
  const payment={id:"payment",invoiceNumber:"TOS-1",status:"PARTIALLY_REFUNDED",provider:"TEST",method:"MOMO",amountMinor:1000,refundedMinor:200,netCollectedMinor:800,pendingRefundCount:1,currencyCode:"GHS",receivedAt:"2026-11-01T00:00:00Z",reconciledAt:null};
  expect(validMerchantBillingOverview({...o,payments:[payment]},"business")).toBe(true);
  for(const patch of [{netCollectedMinor:1000},{refundedMinor:1100},{pendingRefundCount:-1},{status:"SUCCEEDED"},{status:"REFUNDED"}])expect(validMerchantBillingOverview({...o,payments:[{...payment,...patch}]},"business")).toBe(false);
  expect(validMerchantBillingOverview({...o,payments:[{...payment,status:"REFUNDED",refundedMinor:1000,netCollectedMinor:0}]},"business")).toBe(true);
 });
});
