import {describe,it,expect} from "vitest";
import {canReadDesktopReports,canReadAllBranches,verifiedFinancialView} from "./financial-view.js";
const flow={grossRevenueMinor:5000,returnsRevenueMinor:1000,netRevenueMinor:4000,netCogsMinor:2000,grossProfitMinor:2000,expenseMinor:1000,purchaseReturnVarianceMinor:0,operatingProfitMinor:1000,netTaxMinor:0,cashInflowMinor:4000,cashOutflowMinor:1000,netCashMovementMinor:3000,salesCount:2,returnCount:1,averageNetSaleMinor:2000};
const position={cashBalanceMinor:3000,receivablesMinor:0,customerCreditBalanceMinor:0,payablesMinor:0,supplierCreditBalanceMinor:0,inventoryValueMinor:6000,inventoryAvailableValueMinor:6000,inventoryQuarantineValueMinor:0,inventoryOtherValueMinor:0,inventorySnapshotAt:"2026-12-01T00:00:00Z",inventoryIsCurrentSnapshot:true};
const report={businessId:"business",branchId:"branch",currencyCode:"GHS",period:{from:"2026-11-30T00:00:00Z",to:"2026-12-01T00:00:00Z",timezone:"Africa/Accra"},flow,position,daily:[],topItems:[]};
describe("Desktop canonical financial evidence",()=>{
 it("allows only the canonical report roles and limits all-branch selection",()=>{
  expect(canReadDesktopReports("ACCOUNTANT")).toBe(true);
  expect(canReadDesktopReports("CASHIER")).toBe(false);
  expect(canReadAllBranches("MANAGER")).toBe(false);
  expect(canReadAllBranches("OWNER")).toBe(true);
 });
 it("validates scope, currency, integer amounts and current snapshot evidence",()=>{
  expect(verifiedFinancialView(report,"business","branch","GHS")).toBe(true);
  expect(verifiedFinancialView(report,"other","branch","GHS")).toBe(false);
  expect(verifiedFinancialView(report,"business",null,"GHS")).toBe(false);
  expect(verifiedFinancialView(report,"business","branch","USD")).toBe(false);
  expect(verifiedFinancialView({...report,flow:{...flow,netRevenueMinor:NaN}},"business","branch","GHS")).toBe(false);
  expect(verifiedFinancialView({...report,position:{...position,inventoryIsCurrentSnapshot:false}},"business","branch","GHS")).toBe(false);
 });
});
