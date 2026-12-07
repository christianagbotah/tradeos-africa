import {formatMoneyInput} from "@tradeos/contracts";
import type {FinancialSummaryReport,CreditAgingReport,CashForecastResponse} from "@tradeos/contracts";
import {verifiedFinancialView,verifiedCreditAging,verifiedCashForecast} from "./financial-view.js";
export type ExportReport=FinancialSummaryReport|CreditAgingReport|CashForecastResponse;
type Cell=string|number;
function csvCell(v:Cell):string{
 if(typeof v==="number"){
  if(!Number.isFinite(v))throw Error("Invalid numeric cell");
  return String(v);
 }
 // Only untrusted text is formula-neutralized. Amounts have a separate exact decimal encoder.
 const text=/^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
 return '"'+text.replaceAll('"','""')+'"';
}
function moneyCell(value:number,currency:string):string{
 const s=formatMoneyInput(value,currency);
 if(s===null||!/^[-]?\d+(?:\.\d+)?$/.test(s))throw Error("Invalid report amount");
 return s;
}
/** Exports only validated report data, never requests additional tenant records. */
export function buildFinancialCsv(report:ExportReport,businessId:string,branchId:string|null,currency:string):string{
 const lines:string[]=[];
 const row=(...cells:Cell[])=>lines.push(cells.map(csvCell).join(","));
 const amount=(section:string,label:string,value:number)=>lines.push([csvCell(section),csvCell(label),moneyCell(value,currency)].join(","));
 row("TradeOS Africa","Financial report");row("Business ID",businessId);row("Branch ID",branchId??"All authorized branches");row("Currency",currency);
 if("flow" in report){
  if(!verifiedFinancialView(report,businessId,branchId,currency))throw Error("Report evidence invalid");
  row("Report type","Recorded financial summary");row("From (inclusive)",report.period.from);row("To (exclusive)",report.period.to);row("Timezone",report.period.timezone);
  row("Section","Metric","Amount (major currency unit)");
  for(const k of ["grossRevenueMinor","returnsRevenueMinor","netRevenueMinor","netCogsMinor","grossProfitMinor","expenseMinor","purchaseReturnVarianceMinor","operatingProfitMinor","netTaxMinor","cashInflowMinor","cashOutflowMinor","netCashMovementMinor","averageNetSaleMinor"] as const)amount("Recorded flow",k,report.flow[k]);
  row("Recorded flow","Sales count",report.flow.salesCount);row("Recorded flow","Return count",report.flow.returnCount);
  for(const k of ["cashBalanceMinor","receivablesMinor","customerCreditBalanceMinor","payablesMinor","supplierCreditBalanceMinor"] as const)amount("Period-end position",k,report.position[k]);
  if(typeof report.position.customerAdvanceLiabilityMinor==="number"){if(!Number.isSafeInteger(report.position.customerAdvanceLiabilityMinor)||report.position.customerAdvanceLiabilityMinor<0)throw Error("Invalid advance liability");amount("Period-end position","customerAdvanceLiabilityMinor",report.position.customerAdvanceLiabilityMinor);}
  row("Inventory","Current snapshot, not historical",report.position.inventorySnapshotAt);
  for(const k of ["inventoryValueMinor","inventoryAvailableValueMinor","inventoryQuarantineValueMinor","inventoryOtherValueMinor"] as const)amount("Current inventory",k,report.position[k]);
  row("Date","Sales count","Net revenue","Gross profit","Operating profit","Cash movement");
  for(const d of report.daily)lines.push([csvCell(d.date),String(d.salesCount),...([d.netRevenueMinor,d.grossProfitMinor,d.operatingProfitMinor,d.cashNetMinor].map(v=>moneyCell(v,currency)))].join(","));
  row("Item name","Unit","Quantity sold","Quantity returned","Net revenue","Gross profit");
  for(const i of report.topItems)lines.push([csvCell(i.itemName),csvCell(i.unitCode),csvCell(i.quantitySold),csvCell(i.quantityReturned),moneyCell(i.netRevenueMinor,currency),moneyCell(i.grossProfitMinor,currency)].join(","));
 }else if("receivables" in report){
  if(!verifiedCreditAging(report,businessId,branchId,currency))throw Error("Report evidence invalid");
  row("Report type","Credit aging");row("Generated at",report.generatedAt);row("Section","Metric","Amount (major currency unit)");
  for(const [label,side] of [["Customer receivables",report.receivables],["Supplier payables",report.payables]] as const){
   for(const k of ["totalOpenMinor","notDueMinor","overdue1To30DaysMinor","overdue31To60DaysMinor","overdue61To90DaysMinor","overdueOver90DaysMinor","dueWithin7DaysMinor","dueWithin30DaysMinor"] as const)amount(label,k,side[k]);
   row(label,"Obligation count",side.obligationCount);
  }
  row("Note","Due within 30 days includes due within 7 days");
 }else{
  if(!verifiedCashForecast(report,businessId,branchId,currency,report.horizonDays))throw Error("Report evidence invalid");
  row("Report type","Forecast estimate, not guaranteed collections");row("Generated at",report.generatedAt);row("Horizon days",report.horizonDays);row("Confidence",report.confidence.level);
  row("Date","Opening cash","Contractual inflows","Contractual outflows","Baseline inflows","Baseline outflows","Net movement","Closing cash");
  for(const d of report.days)lines.push([csvCell(d.date),...[d.openingCashMinor,d.contractualInflowsMinor,d.contractualOutflowsMinor,d.baselineInflowsMinor,d.baselineOutflowsMinor,d.netMovementMinor,d.closingCashMinor].map(v=>moneyCell(v,currency))].join(","));
  for(const assumption of report.confidence.assumptions)row("Assumption",assumption);
 }
 return "\uFEFF"+lines.join("\r\n")+"\r\n";
}
