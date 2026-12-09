import {describe,it,expect} from "vitest";
import {workspaceLabel,canReviewReceipts,rejectedTransactionGuidance,localRejectionMetadata} from "./workspace-review";
describe("Owner-facing workspace and rejected transaction review",()=>{
 it("renders friendly labels without changing machine values",()=>{
  expect(workspaceLabel("RETAIL_HARDWARE")).toBe("Hardware retail");
  expect(workspaceLabel("OWNER")).toBe("Owner");
  expect(workspaceLabel("POS_ATTENDANT")).toBe("POS attendant");
  expect(workspaceLabel("")).toBe("Not specified");
 });
 it("directs reviewers to original evidence and staff to authorized help",()=>{
  for(const role of ["OWNER","ADMIN","MANAGER","ACCOUNTANT"]){
   expect(canReviewReceipts(role)).toBe(true);
   expect(rejectedTransactionGuidance(role)).toContain("Review the original transaction below");
   expect(rejectedTransactionGuidance(role)).toContain("TradeOS support");
  }
  for(const role of ["CASHIER","POS_ATTENDANT","STAFF","VIEWER","UNKNOWN"]){
   expect(canReviewReceipts(role)).toBe(false);
   expect(rejectedTransactionGuidance(role)).toContain("business owner");
  }
  expect(rejectedTransactionGuidance("OWNER")).toContain("Do not enter a replacement");
 });
 it("only exposes selected device/branch/business rejection metadata, never payload",()=>{
  const scope={businessId:"b",branchId:"main",deviceKey:"device"};
  const row={mutation:{clientMutationId:"original",businessId:"b",branchId:"main",clientId:"device",mutationType:"SALE_CREATE",payload:{private:"hidden"}},result:{errorCode:"FINANCIAL_REPLAY_CONFLICT",errorMessage:"private"},failedAt:"2026-12-09T00:00:00Z"};
  const other=(id:string,patch:object)=>({...row,mutation:{...row.mutation,clientMutationId:id,...patch}});
  const snapshot={failed:[row,other("other-branch",{branchId:"other"}),other("other-business",{businessId:"other"}),other("other-device",{clientId:"other"}),other("not-selected",{})]};
  expect(localRejectionMetadata(snapshot,scope,["original","other-branch","other-business","other-device"])).toEqual([{clientMutationId:"original",mutationType:"SALE_CREATE",failedAt:row.failedAt,errorCode:"FINANCIAL_REPLAY_CONFLICT"}]);
  expect(localRejectionMetadata({failed:[{...row,result:{errorCode:"private value"}}]},scope,["original"])[0]?.errorCode).toBeNull();
 });
});
