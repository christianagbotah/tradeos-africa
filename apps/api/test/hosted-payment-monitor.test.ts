import {describe,it,expect} from "vitest";
import {projectHostedEvidence} from "../src/payment-providers/live-monitor.js";
const row={id:"11111111-1111-4111-8111-111111111111",sale_id:"22222222-2222-4222-8222-222222222222",provider_code:"PAYSTACK",state:"READY",currency_code:"GHS",expected_amount_minor:"4500",payment_method:"MOMO",created_at:new Date("2026-12-01T00:00:00Z"),updated_at:new Date("2026-12-01T00:00:00Z"),sale_status:"OPEN",payment_status:"PENDING",ledger_matches:false,receipt_count:0,payment_count:1,canonical_matches:true};
describe("hosted evidence projection",()=>{
 it("does not equate ready checkout with receipt or bank settlement",()=>{
  expect(projectHostedEvidence({...row,checkout_url:"https://checkout.paystack.com/example",secret:"hidden"} as typeof row)).toEqual({attemptId:row.id,saleId:row.sale_id,provider:"PAYSTACK",state:"READY",currencyCode:"GHS",expectedAmountMinor:"4500",paymentMethod:"MOMO",recordedPayment:"UNPAID_OR_UNCONFIRMED",bankSettlementVerified:false,createdAt:row.created_at.toISOString(),updatedAt:row.updated_at.toISOString()});
 });
 it("requires canonical receipt evidence before displaying verified payment",()=>{
  const paid={...row,state:"RECONCILED",sale_status:"COMPLETED",payment_status:"SUCCEEDED",ledger_matches:true,receipt_count:1};
  expect(projectHostedEvidence(paid).recordedPayment).toBe("VERIFIED_RECEIPT");
  expect(projectHostedEvidence({...paid,receipt_count:2}).recordedPayment).toBe("REVIEW_REQUIRED");
  expect(projectHostedEvidence({...paid,payment_count:2}).recordedPayment).toBe("REVIEW_REQUIRED");
  expect(projectHostedEvidence({...row,receipt_count:1}).recordedPayment).toBe("REVIEW_REQUIRED");
  expect(projectHostedEvidence({...paid,ledger_matches:false}).recordedPayment).toBe("REVIEW_REQUIRED");
  expect(projectHostedEvidence({...paid,canonical_matches:false}).recordedPayment).toBe("REVIEW_REQUIRED");
  expect(projectHostedEvidence({...row,ledger_matches:true}).recordedPayment).toBe("REVIEW_REQUIRED");
 });
 it("refuses corrupt identities or unsafe amounts",()=>{
  for(const bad of [{id:"bad"},{expected_amount_minor:"9007199254740993"},{provider_code:"HUBTEL"},{currency_code:"USD"}])expect(()=>projectHostedEvidence({...row,...bad})).toThrow();
 });
});
