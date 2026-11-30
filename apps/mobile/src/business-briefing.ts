import type {BusinessBriefing,BusinessBriefingRange,BusinessInsightEvidence} from "@tradeos/contracts";
export const BRIEFING_RANGES:readonly {value:BusinessBriefingRange;label:string}[]=[{value:"today",label:"Today"},{value:"week",label:"Week"},{value:"month",label:"Month"}];
import {formatMoney} from "./lib/format";

const evidenceUnits=new Set(["PERCENT","MONTHS","RATIO","MINOR","COUNT"]);
function validEvidence(value:unknown):value is BusinessInsightEvidence{
 if(!value||typeof value!=="object")return false;
 const e=value as BusinessInsightEvidence;
 return typeof e.key==="string"&&e.key.length>0&&typeof e.label==="string"&&e.label.length>0&&Number.isFinite(e.value)&&evidenceUnits.has(e.unit)&&(!(e.unit==="MINOR"||e.unit==="COUNT")||Number.isSafeInteger(e.value))&&(e.unit!=="COUNT"||e.value>=0);
}
export function formatBriefingEvidence(e:BusinessInsightEvidence,currencyCode:string):string{
 if(e.unit==="MINOR")return formatMoney(e.value,currencyCode);
 const value=new Intl.NumberFormat("en-GH",{maximumFractionDigits:2}).format(e.value);
 return e.unit==="PERCENT"?`${value}%`:e.unit==="MONTHS"?`${value} months`:e.unit==="RATIO"?`${value}×`:value;
}
export function validBriefing(input:unknown,businessId:string,branchId:string,currencyCode:string,range:BusinessBriefingRange):input is BusinessBriefing{
 if(!input||typeof input!=="object")return false;
 const b=input as BusinessBriefing;
 if(b.businessId!==businessId||b.branchId!==branchId||b.currencyCode!==currencyCode||b.range!==range||b.engine!=="DETERMINISTIC_HEALTH_V1"||!["INSUFFICIENT","LIMITED","ESTABLISHED"].includes(b.dataQuality)||typeof b.dataQualityMessage!=="string"||!Number.isFinite(Date.parse(b.generatedAt))||!b.period||typeof b.period.timezone!=="string"||!b.health||typeof b.health.headline!=="string"||!["LOW","MEDIUM","HIGH"].includes(b.health.confidence)||!b.metrics||!Array.isArray(b.actions)||b.actions.length>5)return false;
 if(typeof b.period.from!=="string"||typeof b.period.to!=="string"||typeof b.generatedAt!=="string")return false;
 const from=Date.parse(b.period.from),to=Date.parse(b.period.to),generated=Date.parse(b.generatedAt);
 if(![from,to,generated].every(Number.isFinite)||from>=to||to>generated+60000)return false;
 if(b.dataQuality==="INSUFFICIENT"&&b.actions.length!==0)return false;
 try{new Intl.DateTimeFormat("en-GH",{timeZone:b.period.timezone});}catch{return false;}
 if(![b.metrics.netRevenueMinor,b.metrics.operatingProfitMinor,b.metrics.cashBalanceMinor,b.metrics.receivablesMinor,b.metrics.netCashMovementMinor,b.metrics.payablesMinor,b.metrics.salesCount,b.metrics.returnCount].every(Number.isSafeInteger))return false;
 if(b.metrics.salesCount<0||b.metrics.returnCount<0)return false;
 return b.actions.every(a=>!!a&&typeof a.code==="string"&&a.code.length>0&&typeof a.title==="string"&&typeof a.reason==="string"&&typeof a.action==="string"&&["URGENT","HIGH","MEDIUM","LOW"].includes(a.priority)&&Array.isArray(a.evidence)&&a.evidence.every(validEvidence)&&new Set(a.evidence.map(e=>e.key)).size===a.evidence.length)&&new Set(b.actions.map(a=>a.code)).size===b.actions.length&&typeof b.inventorySnapshotAligned==="boolean";
}
