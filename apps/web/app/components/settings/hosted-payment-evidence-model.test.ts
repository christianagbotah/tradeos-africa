import {describe,it,expect} from "vitest";
import {readHostedEvidence} from "./hosted-payment-evidence-model";
const b="11111111-1111-4111-8111-111111111111",branch="22222222-2222-4222-8222-222222222222";
const entry={attemptId:b,saleId:branch,provider:"FLUTTERWAVE",state:"READY",currencyCode:"GHS",expectedAmountMinor:"4500",paymentMethod:"MOMO",recordedPayment:"UNPAID_OR_UNCONFIRMED",bankSettlementVerified:false,updatedAt:"2026-12-01T12:00:00Z"};
const base={businessId:b,branchId:branch,preferredProvider:"FLUTTERWAVE",admittedMethods:[],collectionEnabled:false,releaseStatus:"ROUTES_NOT_RELEASED",hasMore:false,attempts:[entry]};
describe("branch hosted payment evidence",()=>{
 it("projects a scoped nonfinal payment without exposing extra fields",()=>{
  const result=readHostedEvidence({...base,attempts:[{...entry,checkoutUrl:"https://example.test",secret:"hidden"}]},b,branch);
  expect(result.attempts[0]).toEqual({attemptId:b,saleId:branch,provider:"FLUTTERWAVE",state:"READY",amountMinor:4500,paymentMethod:"MOMO",recordedPayment:"UNPAID_OR_UNCONFIRMED",updatedAt:entry.updatedAt});
 });
 it("rejects wrong scope, collection claims, duplicates and misleading evidence",()=>{
  for(const bad of [{...base,branchId:b},{...base,collectionEnabled:true},{...base,attempts:[entry,entry]},{...base,attempts:[{...entry,recordedPayment:"VERIFIED_RECEIPT"}]},{...base,attempts:[{...entry,bankSettlementVerified:true}]},{...base,attempts:[{...entry,expectedAmountMinor:"9007199254740993"}]}])expect(()=>readHostedEvidence(bad,b,branch)).toThrow();
 });
});
