import type {DesktopInventoryItem} from "./desktop-api-client.js";
export function lastKnownSellableStock(row:DesktopInventoryItem|undefined,unit:string|null):number|null{
 if(!row||!unit||row.stockUnitCode!==unit||!Number.isFinite(row.available))return null;
 if(row.reservedForPickup===undefined&&row.sellableAvailable===undefined)return row.available;
 if(typeof row.reservedForPickup!=="number"||!Number.isFinite(row.reservedForPickup)||row.reservedForPickup<0||
    typeof row.sellableAvailable!=="number"||!Number.isFinite(row.sellableAvailable)||
    row.sellableAvailable!==Math.max(0,row.available-row.reservedForPickup))return null;
 return row.sellableAvailable;
}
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
