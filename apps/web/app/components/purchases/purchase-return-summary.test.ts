import {describe,it,expect} from "vitest";
import {summarizeListedPurchaseReturns,validPurchaseReturnTotals} from "@tradeos/contracts";
const row={id:"one",supplierRecoveryMinor:700,inventoryValueRemovedMinor:800,purchasePriceVarianceMinor:-100};
describe("Listed purchase return evidence",()=>{
 it("keeps signed variance and independently sums recovery and valuation",()=>{
  expect(summarizeListedPurchaseReturns([row,{...row,id:"two",supplierRecoveryMinor:900,purchasePriceVarianceMinor:100}])).toEqual({count:2,recoveryMinor:1600,inventoryRemovedMinor:1600,varianceMinor:0,possiblyTruncated:false});
 });
 it("marks potentially capped history",()=>expect(summarizeListedPurchaseReturns(Array.from({length:25},(_,i)=>({...row,id:String(i)})))?.possiblyTruncated).toBe(true));
 it("fails closed on invalid evidence",()=>{
  for(const input of [undefined,[row,row],[{...row,purchasePriceVarianceMinor:100}],[{...row,supplierRecoveryMinor:-1}],[{...row,inventoryValueRemovedMinor:1.5}],Array.from({length:26},(_,i)=>({...row,id:String(i)})),[{...row,supplierRecoveryMinor:Number.MAX_SAFE_INTEGER,inventoryValueRemovedMinor:0,purchasePriceVarianceMinor:Number.MAX_SAFE_INTEGER},row]])expect(summarizeListedPurchaseReturns(input)).toBeNull();
 });
});

describe("Complete purchase return totals",()=>{
 const scope={id:"p",businessId:"b",branchId:"br",currencyCode:"GHS",totalMinor:10000};
 const totals={purchaseId:"p",businessId:"b",branchId:"br",currencyCode:"GHS",count:31,recoveryMinor:6000,inventoryRemovedMinor:7000,varianceMinor:-1000,receiptMinor:10000,receiptLessRecoveryMinor:4000};
 it("accepts more than 25 cases but rejects foreign or inconsistent totals",()=>{
  expect(validPurchaseReturnTotals(totals,scope)).toBe(true);
  for(const patch of [{branchId:"other"},{purchaseId:"other"},{currencyCode:"UGX"},{count:0},{receiptMinor:9999},{receiptLessRecoveryMinor:3999},{varianceMinor:1000},{inventoryRemovedMinor:NaN}])expect(validPurchaseReturnTotals({...totals,...patch},scope)).toBe(false);
 });
});
