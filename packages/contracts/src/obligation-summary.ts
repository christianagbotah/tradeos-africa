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
