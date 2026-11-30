import {describe,expect,it} from "vitest";
import type {FinancialSummaryReport} from "./reports.js";
import {explainFinancialMetric} from "./metric-explanations.js";
const flow={grossRevenueMinor:10000,returnsRevenueMinor:1000,netRevenueMinor:9000,netCogsMinor:5000,grossProfitMinor:4000,expenseMinor:2000,purchaseReturnVarianceMinor:-100,operatingProfitMinor:1900,cashInflowMinor:9000,cashOutflowMinor:11000,netCashMovementMinor:-2000};
const report={flow,previousFlow:{...flow,operatingProfitMinor:1000},position:{cashBalanceMinor:7000,receivablesMinor:1000,payablesMinor:2000,inventoryValueMinor:2500,inventoryAvailableValueMinor:2000,inventoryQuarantineValueMinor:500,inventoryOtherValueMinor:0,inventorySnapshotAt:"2026-11-30T12:00:00Z"},previousPosition:{cashBalanceMinor:9000,receivablesMinor:0,payablesMinor:1000},period:{to:"2026-11-30T00:00:00Z"}} as FinancialSummaryReport;
describe("Canonical metric explanations",()=>{
 it("explains posted profit with signed variance and previous comparison",()=>{
  expect(explainFinancialMetric(report,"operatingProfit")).toMatchObject({valueMinor:1900,previousMinor:1000,deltaMinor:900,components:[{label:"Gross profit",valueMinor:4000},{label:"Operating expenses",valueMinor:-2000},{label:"Purchase return variance",valueMinor:-100}]});
 });
 it("distinguishes negative cash movement from profit and current inventory from history",()=>{
  expect(explainFinancialMetric(report,"cashMovement")?.valueMinor).toBe(-2000);
  expect(explainFinancialMetric(report,"inventory")).toMatchObject({valueMinor:2500,previousMinor:null,deltaMinor:null,asOf:"2026-11-30T12:00:00Z"});
 });
 it("refuses inconsistent, unsafe and unknown totals",()=>{
  expect(explainFinancialMetric({...report,flow:{...report.flow,netRevenueMinor:9001}},"netRevenue")).toBeNull();
  expect(explainFinancialMetric({...report,position:{...report.position,cashBalanceMinor:NaN}},"cashBalance")).toBeNull();
  expect(explainFinancialMetric(report,"unknown" as never)).toBeNull();
 });
});
