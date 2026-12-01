import {describe,it,expect} from "vitest";
import {buildFinancialCsv,type ExportReport} from "./report-export.js";
const flow={grossRevenueMinor:5000,returnsRevenueMinor:1000,netRevenueMinor:4000,netCogsMinor:2000,grossProfitMinor:2000,expenseMinor:1000,purchaseReturnVarianceMinor:0,operatingProfitMinor:-1000,netTaxMinor:0,cashInflowMinor:4000,cashOutflowMinor:1000,netCashMovementMinor:3000,salesCount:2,returnCount:1,averageNetSaleMinor:2000};
const position={cashBalanceMinor:3000,receivablesMinor:0,customerCreditBalanceMinor:0,payablesMinor:0,supplierCreditBalanceMinor:0,inventoryValueMinor:6000,inventoryAvailableValueMinor:6000,inventoryQuarantineValueMinor:0,inventoryOtherValueMinor:0,inventorySnapshotAt:"2026-12-01T00:00:00Z",inventoryIsCurrentSnapshot:true};
const report={businessId:"business",branchId:"branch",currencyCode:"GHS",period:{from:"2026-11-30T00:00:00Z",to:"2026-12-01T00:00:00Z",timezone:"Africa/Accra"},flow,position,daily:[],topItems:[{itemId:"id",itemName:'  =SUM(1,2)',unitCode:'piece',quantitySold:1,quantityReturned:0,netRevenueMinor:Number.MAX_SAFE_INTEGER,grossProfitMinor:-1}]} as unknown as ExportReport;
describe("Desktop report CSV",()=>{
 it("preserves exact signed decimals, scope, currency and current inventory qualifier",()=>{
  const csv=buildFinancialCsv(report,"business","branch","GHS");
  expect(csv).toContain("90071992547409.91,-0.01");
  expect(csv).toContain('-10.00');
  expect(csv).toContain("Current snapshot, not historical");
  expect(csv).toContain("'  =SUM(1,2)");
  expect(csv).toContain("Amount (major currency unit)");
  expect(()=>buildFinancialCsv(report,"another","branch","GHS")).toThrow();
 });
});
