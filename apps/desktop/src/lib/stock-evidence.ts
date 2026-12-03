export { lastKnownSellableStock } from "@tradeos/contracts";
export function recordedStockValueMinor(value:unknown):number|null{
 return typeof value==="number"&&Number.isSafeInteger(value)&&value>=0?value:null;
}
export function totalRecordedStockValueMinor(values:readonly (number|null)[]):number|null{
 let total=0;
 for(const value of values){
  if(value===null||recordedStockValueMinor(value)===null||!Number.isSafeInteger(total+value))return null;
  total+=value;
 }
 return total;
}
export function desktopStockState(sellable:number|null,reorderLevel:number|null):"UNKNOWN"|"OUT"|"LOW"|"AVAILABLE"{
 if(sellable===null||!Number.isFinite(sellable))return "UNKNOWN";
 if(sellable<=0)return "OUT";
 if(reorderLevel!==null&&Number.isFinite(reorderLevel)&&reorderLevel>=0&&sellable<=reorderLevel)return "LOW";
 return "AVAILABLE";
}
