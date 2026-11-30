import {describe,it,expect} from "vitest";
import {purchaseOrderInsight} from "@tradeos/contracts";
const order={lines:[{id:"a",quantity:2,receivedQuantity:2,remainingQuantity:0},{id:"b",quantity:5,receivedQuantity:1,remainingQuantity:4}],receivedTotalMinor:1250,priceVarianceMinor:-50,receiptCount:2,fulfillmentStatus:"PARTIAL"};
describe("Purchase order receiving evidence",()=>{
 it("counts lines without mixing units and preserves signed variance",()=>expect(purchaseOrderInsight(order)).toEqual({totalLines:2,completeLines:1,outstandingLines:1,actualMinor:1250,orderedEquivalentMinor:1300,varianceMinor:-50,receiptCount:2}));
 it("rejects inconsistent evidence",()=>{
  for(const v of [{...order,fulfillmentStatus:"RECEIVED"},{...order,receiptCount:0},{...order,priceVarianceMinor:1500},{...order,receivedTotalMinor:1.5},{...order,lines:[order.lines[0],order.lines[0]]},{...order,lines:[{...order.lines[0],remainingQuantity:1}]}])expect(purchaseOrderInsight(v)).toBeNull();
 });
});
