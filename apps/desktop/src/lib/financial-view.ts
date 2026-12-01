import type {FinancialSummaryReport,CreditAgingReport,CashForecastResponse} from "@tradeos/contracts";
const REPORT_ROLES=new Set(["OWNER","ADMIN","MANAGER","ACCOUNTANT","VIEWER"]);
export const canReadDesktopReports=(role:string)=>REPORT_ROLES.has(role);
export const canReadAllBranches=(role:string)=>role==="OWNER"||role==="ADMIN";
export const financialRanges=[["today","Today"],["yesterday","Yesterday"],["week","This week"],["last_week","Last week"],["month","This month"],["last_month","Last month"],["quarter","This quarter"]] as const;
export type FinancialRange=typeof financialRanges[number][0];
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const safe=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v);
const date=(v:unknown):v is string=>typeof v==="string"&&Number.isFinite(Date.parse(v));
const text=(v:unknown):v is string=>typeof v==="string"&&v.length>0;
const fields=(v:unknown,keys:readonly string[])=>record(v)&&keys.every(k=>safe(v[k]));
const FLOW=["grossRevenueMinor","returnsRevenueMinor","netRevenueMinor","netCogsMinor","grossProfitMinor","expenseMinor","purchaseReturnVarianceMinor","operatingProfitMinor","netTaxMinor","cashInflowMinor","cashOutflowMinor","netCashMovementMinor","salesCount","returnCount","averageNetSaleMinor"];
const POSITION=["cashBalanceMinor","receivablesMinor","customerCreditBalanceMinor","payablesMinor","supplierCreditBalanceMinor","inventoryValueMinor","inventoryAvailableValueMinor","inventoryQuarantineValueMinor","inventoryOtherValueMinor"];
export function verifiedFinancialView(raw:unknown,businessId:string,branchId:string|null,currencyCode:string):raw is FinancialSummaryReport{
 if(!record(raw)||raw.businessId!==businessId||raw.branchId!==branchId||raw.currencyCode!==currencyCode||!record(raw.period)||!date(raw.period.from)||!date(raw.period.to)||Date.parse(raw.period.from)>=Date.parse(raw.period.to)||!text(raw.period.timezone))return false;
 try{new Intl.DateTimeFormat("en-GB",{timeZone:raw.period.timezone}).format(0);}catch{return false;}
 if(!fields(raw.flow,FLOW)||!fields(raw.position,POSITION)||!record(raw.position)||raw.position.inventoryIsCurrentSnapshot!==true||!date(raw.position.inventorySnapshotAt)||!record(raw.flow)||Number(raw.flow.salesCount)<0||Number(raw.flow.returnCount)<0)return false;
 if(!Array.isArray(raw.daily)||raw.daily.length>367||!raw.daily.every(d=>record(d)&&typeof d.date==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(d.date)&&fields(d,["netRevenueMinor","grossProfitMinor","operatingProfitMinor","cashNetMinor","salesCount"])))return false;
 if(!Array.isArray(raw.topItems)||!raw.topItems.every(i=>record(i)&&text(i.itemId)&&text(i.itemName)&&text(i.unitCode)&&fields(i,["netRevenueMinor","grossProfitMinor"])&&typeof i.quantitySold==="number"&&Number.isFinite(i.quantitySold)&&typeof i.quantityReturned==="number"&&Number.isFinite(i.quantityReturned)))return false;
 return true;
}

const sameScope=(raw:unknown,b:string,branch:string|null,c:string):raw is Record<string,unknown>=>record(raw)&&raw.businessId===b&&raw.branchId===branch&&raw.currencyCode===c;
const AGING=["totalOpenMinor","notDueMinor","dueWithin7DaysMinor","dueWithin30DaysMinor","overdue1To30DaysMinor","overdue31To60DaysMinor","overdue61To90DaysMinor","overdueOver90DaysMinor","obligationCount"];
export function verifiedCreditAging(raw:unknown,b:string,branch:string|null,c:string):raw is CreditAgingReport{
 if(!sameScope(raw,b,branch,c)||!date(raw.generatedAt))return false;
 return [raw.receivables,raw.payables].every(side=>{
  if(!record(side)||!fields(side,AGING)||!AGING.every(k=>Number(side[k])>=0))return false;
  const buckets=["notDueMinor","overdue1To30DaysMinor","overdue31To60DaysMinor","overdue61To90DaysMinor","overdueOver90DaysMinor"];
  return buckets.reduce((n,k)=>n+BigInt(Number(side[k])),0n)===BigInt(Number(side.totalOpenMinor))&&Number(side.dueWithin7DaysMinor)<=Number(side.dueWithin30DaysMinor)&&Number(side.dueWithin30DaysMinor)<=Number(side.notDueMinor)&&(side.oldestDueAt===null||date(side.oldestDueAt));
 });
}
export function verifiedCashForecast(raw:unknown,b:string,branch:string|null,c:string,horizon:number):raw is CashForecastResponse{
 if(!sameScope(raw,b,branch,c)||!date(raw.generatedAt)||raw.horizonDays!==horizon||![7,14,30].includes(horizon)||!record(raw.summary)||!record(raw.confidence)||!Array.isArray(raw.days)||raw.days.length!==horizon)return false;
 const summary=raw.summary,confidence=raw.confidence;
 if(!fields(summary,["openingCashMinor","projectedClosingCashMinor","lowestProjectedCashMinor","totalContractualInflowsMinor","totalContractualOutflowsMinor","totalBaselineInflowsMinor","totalBaselineOutflowsMinor","overdueReceivablesMinor","overduePayablesMinor"])||!fields(confidence,["historyDaysAvailable"])||!["HIGH","MEDIUM","LOW"].includes(String(confidence.level))||!Array.isArray(confidence.assumptions)||!confidence.assumptions.every(a=>typeof a==="string"))return false;
 let opening=BigInt(Number(summary.openingCashMinor)),prior="",lowest:bigint|null=null,firstNegative:string|null=null;
 for(const d of raw.days){
  if(!record(d)||typeof d.date!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(d.date)||!date(d.date)||d.date<=prior||!fields(d,["openingCashMinor","closingCashMinor","netMovementMinor","contractualInflowsMinor","contractualOutflowsMinor","baselineInflowsMinor","baselineOutflowsMinor"]))return false;
  const close=BigInt(Number(d.closingCashMinor));
  if(BigInt(Number(d.openingCashMinor))!==opening||opening+BigInt(Number(d.netMovementMinor))!==close)return false;
  if(lowest===null||close<lowest)lowest=close;
  if(close<0n&&firstNegative===null)firstNegative=d.date;
  opening=close;prior=d.date;
 }
 return opening===BigInt(Number(summary.projectedClosingCashMinor))&&lowest===BigInt(Number(summary.lowestProjectedCashMinor))&&firstNegative===summary.firstNegativeCashDate;
}
