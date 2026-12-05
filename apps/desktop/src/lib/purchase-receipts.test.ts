import {describe,it,expect} from "vitest";
import {parsePurchaseReceipts,parsePurchaseReceipt} from "./purchase-receipts.js";
const id="11111111-1111-4111-8111-111111111111",b="22222222-2222-4222-8222-222222222222",branch="33333333-3333-4333-8333-333333333333",scope={businessId:b,branchId:branch},at="2026-12-01T00:00:00Z";
const row={id,supplierId:b,supplierName:"Test supplier",supplierReference:null,purchaseOrderId:null,purchaseOrderNumber:null,currencyCode:"GHS",totalMinor:3000,settlementMethod:"SUPPLIER_CREDIT",receivedAt:at,receiverName:null};
const line={id,itemId:b,itemName:"Test bottle",purchaseOrderLineId:null,purchaseUnitCode:"bottle",purchaseQuantity:30,stockUnitCode:"ml",stockQuantity:22500,unitCostMinor:100,lineCostMinor:3000,returnedQuantity:26,remainingQuantity:4,returnedRecoveryMinor:2600};
const returns=Array.from({length:25},(_,i)=>({id:"aaaaaaaa-aaaa-4aaa-8aaa-"+String(i).padStart(12,"0"),recoveryMethod:"CREDIT_NOTE",supplierRecoveryMinor:100,inventoryValueRemovedMinor:90,purchasePriceVarianceMinor:10,occurredAt:at}));
const totals={...scope,purchaseId:id,currencyCode:"GHS",count:26,recoveryMinor:2600,inventoryRemovedMinor:2340,varianceMinor:260,receiptMinor:3000,receiptLessRecoveryMinor:400};
const detail={purchase:{...row,...scope,status:"RECEIVED"},lines:[line],returnTotals:totals,returns};
describe("Desktop purchase receipt evidence",()=>{
 it("checks the selected branch and preserves historical currency",()=>{
  expect(parsePurchaseReceipts({...scope,purchases:[{...row,currencyCode:"TND",lineCount:1}]},scope)[0]?.currencyCode).toBe("TND");
  expect(()=>parsePurchaseReceipts({...scope,branchId:"foreign",purchases:[]},scope)).toThrow();
  expect(parsePurchaseReceipt(detail,scope,id).returnTotals).toEqual(totals);
  expect(()=>parsePurchaseReceipt({...detail,lines:[{...line,remainingQuantity:3}]},scope,id)).toThrow();
  expect(()=>parsePurchaseReceipt({...detail,lines:[{...line,lineCostMinor:3001}]},scope,id)).toThrow();
 });
 it("never promotes a truncated history or inconsistent aggregate as complete",()=>{
  expect(parsePurchaseReceipt({...detail,returnTotals:null},scope,id).returnTotals).toBeNull();
  expect(parsePurchaseReceipt({...detail,returnTotals:{...totals,count:25}},scope,id).returnTotals).toBeNull();
  expect(parsePurchaseReceipt({...detail,returnTotals:{...totals,branchId:"foreign"}},scope,id).returnTotals).toBeNull();
  expect(parsePurchaseReceipt({...detail,lines:[{...line,returnedRecoveryMinor:2500}]},scope,id).returnTotals).toBeNull();
 });
});
