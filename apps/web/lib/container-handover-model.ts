import type {SalonActor} from "./salon-workspace-model";
type Scope={businessId:string;branchId:string};
export type Counts={expectedUsable:number;expectedDamaged:number;customerOutstanding:number;countedUsable:number;countedDamaged:number};
export type Command=Counts&{poolId:string;staffShiftId:string;commandId:string;note:string;physicalConfirmed:true};
export type Handover=Counts&Scope&{handoverId:string;poolId:string;staffShiftId:string;operatingDayId:string;actorStaffId:string;commandId:string;note:string;occurredAt:string;usableVariance:number;damagedVariance:number;totalVariance:number;matched:boolean};
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const id=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const count=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0&&v<=1000000;
const note=(v:unknown):v is string=>typeof v==="string"&&v.trim()===v&&v.length>0&&v.length<=250&&!/[\u0000-\u001f\u007f]/.test(v);
const time=(v:unknown):v is string=>typeof v==="string"&&Number.isFinite(Date.parse(v));
const scope=(v:Record<string,unknown>,s:Scope)=>v.businessId===s.businessId&&v.branchId===s.branchId;
function counts(v:Record<string,unknown>):v is Record<string,unknown>&Counts{return count(v.expectedUsable)&&count(v.expectedDamaged)&&count(v.customerOutstanding)&&count(v.countedUsable)&&count(v.countedDamaged)&&v.expectedUsable+v.expectedDamaged+v.customerOutstanding<=1000000&&v.countedUsable+v.countedDamaged<=1000000;}
export function variance(c:Counts){const usableVariance=c.countedUsable-c.expectedUsable,damagedVariance=c.countedDamaged-c.expectedDamaged;return {usableVariance,damagedVariance,totalVariance:usableVariance+damagedVariance,matched:usableVariance===0&&damagedVariance===0};}
export function verifyHandover(v:unknown,s:Scope):Handover{
 if(!record(v)||!scope(v,s)||!id(v.handoverId)||!id(v.poolId)||!id(v.staffShiftId)||!id(v.operatingDayId)||!id(v.actorStaffId)||!id(v.commandId)||!counts(v)||!note(v.note)||!time(v.occurredAt))throw Error("Invalid handover evidence.");
 const x=variance(v);if(v.usableVariance!==x.usableVariance||v.damagedVariance!==x.damagedVariance||v.totalVariance!==x.totalVariance||v.matched!==x.matched)throw Error("Handover variance does not reconcile.");
 return v as unknown as Handover;
}
export function verifyHandovers(v:unknown,s:Scope){
 if(!record(v)||!scope(v,s)||!Array.isArray(v.handovers)||v.handovers.length>200||typeof v.hasMore!=="boolean")throw Error("Handover history unavailable.");
 let activeShift:{shiftId:string;operatingDayId:string;openedAt:string}|null=null;
 if(v.activeShift!==null){if(!record(v.activeShift)||!id(v.activeShift.shiftId)||!id(v.activeShift.operatingDayId)||!time(v.activeShift.openedAt))throw Error("Invalid active shift.");activeShift={shiftId:v.activeShift.shiftId,operatingDayId:v.activeShift.operatingDayId,openedAt:v.activeShift.openedAt};}
 const handovers=v.handovers.map(x=>verifyHandover(x,s));if(new Set(handovers.map(x=>x.handoverId)).size!==handovers.length||new Set(handovers.map(x=>x.staffShiftId+":"+x.poolId)).size!==handovers.length)throw Error("Duplicate handover evidence.");
 return {activeShift,handovers,hasMore:v.hasMore};
}
export function handoverKey(accountId:string,a:SalonActor){return "tradeos.container.handover.pending.v1:"+JSON.stringify([accountId,a.businessId,a.branchId,a.staffId,a.clientId,a.role]);}
export function decodeHandover(raw:string|null,key:string):Command|null{if(raw===null)return null;const bad=()=>{throw Error("Invalid pending handover; contact support.");};if(raw.length>3000)return bad();let v:unknown;try{v=JSON.parse(raw);}catch{return bad();}if(!record(v)||Object.keys(v).length!==2||v.key!==key||!record(v.command))return bad();const c=v.command;if(Object.keys(c).length!==10||!id(c.poolId)||!id(c.staffShiftId)||!id(c.commandId)||!counts(c)||!note(c.note)||c.physicalConfirmed!==true)return bad();return c as unknown as Command;}
export function saveHandover(storage:Pick<Storage,"getItem"|"setItem">,key:string,c:Command){const raw=JSON.stringify({key,command:c});decodeHandover(raw,key);const old=storage.getItem(key);if(old!==null&&old!==raw)throw Error("Another handover awaits confirmation.");storage.setItem(key,raw);if(storage.getItem(key)!==raw)throw Error("Handover recovery unavailable.");}
export function clearHandover(storage:Pick<Storage,"getItem"|"removeItem">,key:string,c:Command){if(storage.getItem(key)!==JSON.stringify({key,command:c}))throw Error("Handover recovery changed.");storage.removeItem(key);if(storage.getItem(key)!==null)throw Error("Handover recovery could not be cleared.");}
export function confirmHandover(v:unknown,c:Command,a:SalonActor){if(!record(v)||typeof v.replayed!=="boolean")throw Error("Handover confirmation unavailable.");const h=verifyHandover(v.handover,a);if(h.actorStaffId!==a.staffId||h.poolId!==c.poolId||h.staffShiftId!==c.staffShiftId||h.commandId!==c.commandId||h.expectedUsable!==c.expectedUsable||h.expectedDamaged!==c.expectedDamaged||h.customerOutstanding!==c.customerOutstanding||h.countedUsable!==c.countedUsable||h.countedDamaged!==c.countedDamaged||h.note!==c.note)throw Error("Handover confirmation differs.");return {handover:h,replayed:v.replayed};}
