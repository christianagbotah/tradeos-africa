import {describe,it,expect} from "vitest";
import {canReadDesktopReports,canReadAllBranches,verifiedFinancialView,verifiedCreditAging,verifiedCashForecast} from "./financial-view.js";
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

it("rejects incomplete or inconsistent credit buckets",()=>{
 const side={totalOpenMinor:100,notDueMinor:60,dueWithin7DaysMinor:20,dueWithin30DaysMinor:40,overdue1To30DaysMinor:40,overdue31To60DaysMinor:0,overdue61To90DaysMinor:0,overdueOver90DaysMinor:0,obligationCount:2,oldestDueAt:null};
 const aging={businessId:"business",branchId:"branch",currencyCode:"GHS",generatedAt:"2026-12-01T00:00:00Z",receivables:side,payables:side};
 expect(verifiedCreditAging(aging,"business","branch","GHS")).toBe(true);
 expect(verifiedCreditAging({...aging,receivables:{...side,totalOpenMinor:99}},"business","branch","GHS")).toBe(false);
 expect(verifiedCreditAging(aging,"other","branch","GHS")).toBe(false);
});
it("checks forecast continuity and exact requested horizon",()=>{
 const days=Array.from({length:7},(_,i)=>({date:"2026-12-0"+(i+1),openingCashMinor:100-i*20,closingCashMinor:80-i*20,netMovementMinor:-20,contractualInflowsMinor:0,contractualOutflowsMinor:20,baselineInflowsMinor:0,baselineOutflowsMinor:0}));
 const forecast={businessId:"business",branchId:"branch",currencyCode:"GHS",generatedAt:"2026-12-01T00:00:00Z",horizonDays:7,days,summary:{openingCashMinor:100,projectedClosingCashMinor:-40,lowestProjectedCashMinor:-40,firstNegativeCashDate:"2026-12-06",totalContractualInflowsMinor:0,totalContractualOutflowsMinor:140,totalBaselineInflowsMinor:0,totalBaselineOutflowsMinor:0,overdueReceivablesMinor:0,overduePayablesMinor:0},confidence:{level:"LOW",historyDaysAvailable:0,assumptions:["Estimate"]}};
 expect(verifiedCashForecast(forecast,"business","branch","GHS",7)).toBe(true);
 expect(verifiedCashForecast(forecast,"business","branch","GHS",14)).toBe(false);
 expect(verifiedCashForecast({...forecast,days:[{...days[0],openingCashMinor:90},...days.slice(1)]},"business","branch","GHS",7)).toBe(false);
});
