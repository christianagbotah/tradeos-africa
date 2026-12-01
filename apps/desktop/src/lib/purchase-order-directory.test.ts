import {describe,it,expect} from "vitest";
import {parsePurchaseOrders,parsePurchaseOrder,canReadPurchaseOrders} from "./purchase-order-directory.js";
const id="11111111-1111-4111-8111-111111111111",supplier="22222222-2222-4222-8222-222222222222",branch="33333333-3333-4333-8333-333333333333",scope={businessId:supplier,branchId:branch,currencyCode:"GHS"},at="2026-12-01T00:00:00Z";
const row={...scope,id,supplierId:supplier,orderNumber:"PO-0001",supplierName:"Synthetic supplier",supplierPhone:null,supplierEmail:null,supplierAddress:null,businessName:"Synthetic business",branchName:"Main",status:"ISSUED",notes:"",expectedDeliveryDate:"2026-12-05",subtotalMinor:1000,taxMinor:150,totalMinor:1150,issuedAt:at,cancelledAt:null,createdAt:at,updatedAt:at};
const line={id,itemId:supplier,itemName:"Item",itemSku:null,purchaseUnitCode:"BOX",purchaseUnitLabel:"Box",quantity:2.5,receivedQuantity:1.25,remainingQuantity:1.25,unitCostMinor:400,lineNetMinor:1000,lineTaxMinor:150,lineTotalMinor:1150,receivedCostMinor:510,priceVarianceMinor:10};
const receipt={id:supplier,receivedAt:at,totalMinor:560,supplierReference:null,settlementMethod:"SUPPLIER_CREDIT"};
const order={...row,lines:[line],fulfillmentStatus:"PARTIAL",canReceive:true,receivedTotalMinor:560,priceVarianceMinor:10,receiptCount:1,receipts:[receipt]};
describe("Desktop purchase order evidence",()=>{
 it("accepts exact branch/currency and reconciled partial deliveries without exposing extra fields",()=>{
  expect(parsePurchaseOrders({orders:[{...row,extra:"hidden"}]},scope)).toEqual([row]);
  expect(parsePurchaseOrder({order},scope,id)).toEqual(order);
  expect(canReadPurchaseOrders("INVENTORY")).toBe(true);expect(canReadPurchaseOrders("POS_ATTENDANT")).toBe(false);
 });
 it("rejects foreign scope, invalid dates, duplicate references and inconsistent totals",()=>{
  for(const value of [{...row,businessId:"foreign"},{...row,branchId:"foreign"},{...row,currencyCode:"USD"},{...row,expectedDeliveryDate:"2026-02-30"},{...row,totalMinor:1151}])expect(()=>parsePurchaseOrders({orders:[value]},scope)).toThrow();
  expect(()=>parsePurchaseOrders({orders:[row,row]},scope)).toThrow();
  for(const value of [{...order,lines:[{...line,remainingQuantity:1.26}]},{...order,priceVarianceMinor:11},{...order,fulfillmentStatus:"RECEIVED"},{...order,canReceive:false},{...order,receivedTotalMinor:559},{...order,receiptCount:2},{...order,receipts:[receipt,receipt],receiptCount:2,receivedTotalMinor:1120}])expect(()=>parsePurchaseOrder({order:value},scope,id)).toThrow();
 });
 it("distinguishes complete and bounded receipt history",()=>{
  const receipts=Array.from({length:100},(_,i)=>({...receipt,id:"aaaaaaaa-aaaa-4aaa-8aaa-"+String(i).padStart(12,"0"),totalMinor:1}));
  const bounded={...order,receiptCount:101,receipts,receivedTotalMinor:101};
  expect(parsePurchaseOrder({order:bounded},scope,id).receiptCount).toBe(101);
  expect(()=>parsePurchaseOrder({order:{...bounded,receivedTotalMinor:99}},scope,id)).toThrow();
 });
});
