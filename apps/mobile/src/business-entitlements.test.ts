import {describe,expect,it} from "vitest";
import {validBusinessEntitlementOverview,branchEntitlementLabel,aiEntitlementLabel} from "@tradeos/contracts";
const evidence={businessId:"business",checkedAt:"2026-11-30T12:00:00Z",branches:{source:"PLAN",activeCount:3,limit:2,canAdd:false},aiInsights:{source:"OVERRIDE",allowed:true}};
describe("Merchant plan evidence",()=>{
 it("validates scope and does not confuse unconfigured, exceeded and malformed policy",()=>{
  expect(validBusinessEntitlementOverview(evidence,"other")).toBe(false);
  expect(validBusinessEntitlementOverview({...evidence,branches:{...evidence.branches,canAdd:true}},"business")).toBe(false);
  if(validBusinessEntitlementOverview(evidence,"business")){
   expect(branchEntitlementLabel(evidence.branches)).toContain("limit reached");
   expect(aiEntitlementLabel(evidence.aiInsights)).toContain("included");
  }else throw Error("Valid evidence rejected");
  expect(validBusinessEntitlementOverview({...evidence,branches:{source:"INTEGRITY_REVIEW",activeCount:3,limit:null,canAdd:null}},"business")).toBe(true);
 });
});
