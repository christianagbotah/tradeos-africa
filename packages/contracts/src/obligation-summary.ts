/** Advisory calculation over the loaded account detail, never the complete ledger.
 * Device time is explicitly supplied by the presentation layer. No mutation. */
export function summarizeListedObligations(input:unknown,asOf:number){
 if(!Array.isArray(input)||!Number.isFinite(asOf))return null;
 const seen=new Set<string>();
 let openMinor=0,pastDueMinor=0,openCount=0,pastDueCount=0;
 for(const value of input){
  if(!value||typeof value!=="object")return null;
  const {id,originalMinor,openMinor:amount,dueAt}=value;
  if(typeof id!=="string"||!id||seen.has(id)||!Number.isSafeInteger(originalMinor)||originalMinor<0||!Number.isSafeInteger(amount)||amount<0||amount>originalMinor||typeof dueAt!=="string"||!Number.isFinite(Date.parse(dueAt)))return null;
  seen.add(id);
  if(amount===0)continue;
  openCount++;openMinor+=amount;
  if(Date.parse(dueAt)<asOf){pastDueCount++;pastDueMinor+=amount;}
  if(!Number.isSafeInteger(openMinor)||!Number.isSafeInteger(pastDueMinor))return null;
 }
 return {openMinor,pastDueMinor,openCount,pastDueCount};
}

export type AccountObligationKind = "customer" | "supplier";
export interface AccountObligationOverview {
  businessId:string; branchId:string; kind:AccountObligationKind; accountId:string;
  currencyCode:string; asOf:string;
  openMinor:number; pastDueMinor:number; dueWithin7DaysMinor:number; laterMinor:number;
  openCount:number; pastDueCount:number; dueWithin7DaysCount:number; laterCount:number;
  supplierActivity?:SupplierProcurementActivity | null;
  customerActivity?:CustomerTradingActivity | null;
}
export function validAccountObligationOverview(input:unknown,businessId:string,branchId:string,kind:AccountObligationKind,accountId:string,currencyCode:string):input is AccountObligationOverview {
  if(!input||typeof input!=="object")return false;
  const v=input as AccountObligationOverview;
  if(v.businessId!==businessId||v.branchId!==branchId||v.kind!==kind||v.accountId!==accountId||v.currencyCode!==currencyCode||
    typeof v.asOf!=="string"||!Number.isFinite(Date.parse(v.asOf)))return false;
  const numbers=[v.openMinor,v.pastDueMinor,v.dueWithin7DaysMinor,v.laterMinor,v.openCount,v.pastDueCount,v.dueWithin7DaysCount,v.laterCount];
  return numbers.every(n=>Number.isSafeInteger(n)&&n>=0)&&
    v.openMinor===v.pastDueMinor+v.dueWithin7DaysMinor+v.laterMinor&&
    v.openCount===v.pastDueCount+v.dueWithin7DaysCount+v.laterCount&&
    [[v.openMinor,v.openCount],[v.pastDueMinor,v.pastDueCount],[v.dueWithin7DaysMinor,v.dueWithin7DaysCount],[v.laterMinor,v.laterCount]].every(([amount,count])=>(amount===0)===(count===0));
}

/** Supplier-specific recorded activity, not a rating, forecast or cash balance. */
export interface SupplierProcurementActivity {
 businessId:string;branchId:string;supplierId:string;currencyCode:string;
 from:string;to:string;localDate:string;
 receiptCount:number;receiptMinor:number;creditReceiptMinor:number;otherReceiptMinor:number;
 returnCount:number;returnRecoveryMinor:number;creditNoteRecoveryMinor:number;otherRecoveryMinor:number;
 creditPaymentCount:number;creditPaymentMinor:number;
 openOrderCount:number;overdueOrderCount:number;undatedOrderCount:number;
}
export function validSupplierProcurementActivity(input:unknown,scope:{businessId:string;branchId:string;accountId:string;currencyCode:string}):input is SupplierProcurementActivity{
 if(!input||typeof input!=="object")return false;
 const s=input as SupplierProcurementActivity;
 if(s.businessId!==scope.businessId||s.branchId!==scope.branchId||s.supplierId!==scope.accountId||s.currencyCode!==scope.currencyCode||
    typeof s.from!=="string"||typeof s.to!=="string"||Date.parse(s.to)-Date.parse(s.from)!==30*86400000||
    typeof s.localDate!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(s.localDate)||!Number.isFinite(Date.parse(s.localDate)))return false;
 const values=[s.receiptCount,s.receiptMinor,s.creditReceiptMinor,s.otherReceiptMinor,s.returnCount,s.returnRecoveryMinor,s.creditNoteRecoveryMinor,s.otherRecoveryMinor,s.creditPaymentCount,s.creditPaymentMinor,s.openOrderCount,s.overdueOrderCount,s.undatedOrderCount];
 return values.every(n=>Number.isSafeInteger(n)&&n>=0)&&
 s.receiptMinor===s.creditReceiptMinor+s.otherReceiptMinor&&s.returnRecoveryMinor===s.creditNoteRecoveryMinor+s.otherRecoveryMinor&&
 (s.receiptCount>0||s.receiptMinor===0)&&(s.returnCount>0||s.returnRecoveryMinor===0)&&
 (s.creditPaymentCount>0)===(s.creditPaymentMinor>0)&&s.overdueOrderCount+s.undatedOrderCount<=s.openOrderCount;
}

/** Recorded branch activity; not a credit score or customer value prediction. */
export interface CustomerTradingActivity {
 businessId:string;branchId:string;customerId:string;currencyCode:string;from:string;to:string;
 salesCount:number;grossRevenueMinor:number;returnCount:number;revenueReversalMinor:number;netRevenueMinor:number;
 creditPaymentCount:number;creditPaymentMinor:number;
}
export function validCustomerTradingActivity(input:unknown,scope:{businessId:string;branchId:string;accountId:string;currencyCode:string}):input is CustomerTradingActivity{
 if(!input||typeof input!=="object")return false;
 const c=input as CustomerTradingActivity;
 if(c.businessId!==scope.businessId||c.branchId!==scope.branchId||c.customerId!==scope.accountId||c.currencyCode!==scope.currencyCode||
  typeof c.from!=="string"||typeof c.to!=="string"||Date.parse(c.to)-Date.parse(c.from)!==30*86400000)return false;
 return [c.salesCount,c.grossRevenueMinor,c.returnCount,c.revenueReversalMinor,c.creditPaymentCount,c.creditPaymentMinor].every(n=>Number.isSafeInteger(n)&&n>=0)&&
  Number.isSafeInteger(c.netRevenueMinor)&&c.netRevenueMinor===c.grossRevenueMinor-c.revenueReversalMinor&&
  (c.salesCount>0||c.grossRevenueMinor===0)&&(c.returnCount>0||c.revenueReversalMinor===0)&&
  (c.creditPaymentCount>0)===(c.creditPaymentMinor>0);
}
