import type {BusinessBriefing,BusinessBriefingRange} from "@tradeos/contracts";
export const BRIEFING_RANGES:readonly {value:BusinessBriefingRange;label:string}[]=[{value:"today",label:"Today"},{value:"week",label:"Week"},{value:"month",label:"Month"}];
export function validBriefing(input:unknown,businessId:string,branchId:string,currencyCode:string,range:BusinessBriefingRange):input is BusinessBriefing{
 if(!input||typeof input!=="object")return false;
 const b=input as BusinessBriefing;
 if(b.businessId!==businessId||b.branchId!==branchId||b.currencyCode!==currencyCode||b.range!==range||b.engine!=="DETERMINISTIC_HEALTH_V1"||!["INSUFFICIENT","LIMITED","ESTABLISHED"].includes(b.dataQuality)||typeof b.dataQualityMessage!=="string"||!Number.isFinite(Date.parse(b.generatedAt))||!b.period||typeof b.period.timezone!=="string"||!b.health||typeof b.health.headline!=="string"||typeof b.health.confidence!=="string"||!b.metrics||!Array.isArray(b.actions)||b.actions.length>5)return false;
 try{new Intl.DateTimeFormat("en-GH",{timeZone:b.period.timezone});}catch{return false;}
 if(![b.metrics.netRevenueMinor,b.metrics.operatingProfitMinor,b.metrics.cashBalanceMinor,b.metrics.receivablesMinor].every(Number.isSafeInteger))return false;
 return b.actions.every(a=>!!a&&typeof a.code==="string"&&typeof a.title==="string"&&typeof a.reason==="string"&&typeof a.action==="string")&&typeof b.inventorySnapshotAligned==="boolean";
}
