import {describe,it,expect} from "vitest";
import {canReadPostedSales,validPostedSales,validPostedSale,postedReceiptAvailable} from "./posted-sales.js";
const id="11111111-1111-4111-8111-111111111111",businessId="22222222-2222-4222-8222-222222222222",branchId="33333333-3333-4333-8333-333333333333";
const summary={id,status:"COMPLETED",currencyCode:"GHS",totalMinor:1200,refundTotalMinor:0,refundSettledMinor:0,refundPendingMinor:0,refundFailedMinor:0,createdAt:"2026-12-01T00:00:00Z",completedAt:"2026-12-01T00:00:01Z",customer:null,cashierName:null,payments:[]};
const detail={...summary,businessId,branchId,lines:[{id,itemName:"Waakye",quantity:1,saleUnitCode:"plate",unitNetMinor:1200,lineTotalMinor:1200,quantityReturned:0}]};
describe("Posted desktop sales response",()=>{
 it("uses current server summary shape rather than legacy items",()=>{
  expect(validPostedSales({sales:[summary]})).toBe(true);
  expect(validPostedSales({items:[summary]})).toBe(false);
  expect(validPostedSales({sales:[summary,summary]})).toBe(false);
  expect(validPostedSales({sales:[{...summary,totalMinor:NaN}]})).toBe(false);
  expect(canReadPostedSales("POS_ATTENDANT")).toBe(false);
 });
 it("validates exact branch and sale and does not release pending receipts",()=>{
  expect(validPostedSale({sale:detail},businessId,branchId,id)).toBe(true);
  expect(validPostedSale({sale:detail},businessId,id,id)).toBe(false);
  expect(postedReceiptAvailable(detail)).toBe(true);
  expect(postedReceiptAvailable({...detail,status:"AWAITING_PAYMENT"})).toBe(false);
  expect(postedReceiptAvailable({...detail,payments:[{id,method:"MOMO",amountMinor:1200,status:"PENDING",refundedMinor:0}]})).toBe(false);
 });
});
