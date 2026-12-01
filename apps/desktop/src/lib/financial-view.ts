import type {FinancialSummaryReport} from "@tradeos/contracts";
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
