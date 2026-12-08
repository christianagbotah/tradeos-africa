import type {SalonActor} from "./salon-workspace-model";
type Scope={businessId:string;branchId:string};
export type Kind="ISSUE"|"RETURN_USABLE"|"RETURN_DAMAGED"|"ADD_USABLE"|"RETIRE_DAMAGED";
export type Pool=Scope&{poolId:string;code:string;label:string;initialUsable:number;total:number;usable:number;outstanding:number;damaged:number};
export type Event=Scope&{eventId:string;poolId:string;customerId:string|null;actorStaffId:string;commandId:string;kind:Kind;quantity:number;note:string;occurredAt:string;operatingDayId:string|null;staffShiftId:string|null};
export type Command={kind:"POOL";poolId:string;code:string;label:string;initialUsable:number}|{kind:"MOVE";poolId:string;customerId:string|null;commandId:string;movement:Kind;quantity:number;note:string;physicalConfirmed:true};
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const id=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const text=(v:unknown,n:number):v is string=>typeof v==="string"&&v.trim()===v&&v.length>0&&v.length<=n&&!/[\u0000-\u001f\u007f]/.test(v);
const count=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0&&v<=1000000;
const code=(v:unknown):v is string=>typeof v==="string"&&v.length<=24&&/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(v);
const kind=(v:unknown):v is Kind=>typeof v==="string"&&["ISSUE","RETURN_USABLE","RETURN_DAMAGED","ADD_USABLE","RETIRE_DAMAGED"].includes(v);
export const isCustomerMovement=(k:Kind)=>["ISSUE","RETURN_USABLE","RETURN_DAMAGED"].includes(k);
export function parseCount(v:string){if(!/^\d{1,7}$/.test(v.trim()))return null;const n=Number(v);return count(n)?n:null;}
const scope=(v:Record<string,unknown>,s:Scope)=>v.businessId===s.businessId&&v.branchId===s.branchId;
export function verifyPool(v:unknown,s:Scope):Pool{
 if(!record(v)||!scope(v,s)||!id(v.poolId)||!code(v.code)||!text(v.label,80)||!count(v.initialUsable)||!count(v.total)||!count(v.usable)||!count(v.outstanding)||!count(v.damaged)||v.total!==v.usable+v.outstanding+v.damaged)throw Error("Container pool counts do not reconcile.");return v as unknown as Pool;
}
export function verifyEvent(v:unknown,s:Scope):Event{
 if(!record(v)||!scope(v,s)||!id(v.eventId)||!id(v.poolId)||!id(v.actorStaffId)||!id(v.commandId)||!kind(v.kind)||!(isCustomerMovement(v.kind)?id(v.customerId):v.customerId===null)||!count(v.quantity)||v.quantity===0||!text(v.note,250)||typeof v.occurredAt!=="string"||!Number.isFinite(Date.parse(v.occurredAt))||!(v.operatingDayId===null||id(v.operatingDayId))||!(v.staffShiftId===null||id(v.staffShiftId)&&id(v.operatingDayId)))throw Error("Invalid container event evidence.");return v as unknown as Event;
}
export function verifyContainers(v:unknown,s:Scope){
 if(!record(v)||!scope(v,s)||!Array.isArray(v.pools)||v.pools.length>100||!Array.isArray(v.customerBalances)||v.customerBalances.length>500||!Array.isArray(v.events)||v.events.length>100||typeof v.hasMore!=="boolean")throw Error("Container workspace unavailable.");
 const pools=v.pools.map(x=>verifyPool(x,s)),ids=new Set(pools.map(x=>x.poolId));if(ids.size!==pools.length||new Set(pools.map(x=>x.code)).size!==pools.length)throw Error("Duplicate container pool.");
 const seen=new Set<string>(),customerBalances:{poolId:string;customerId:string;outstanding:number}[]=[];
 for(const x of v.customerBalances){if(!record(x)||!id(x.poolId)||!ids.has(x.poolId)||!id(x.customerId)||!count(x.outstanding)||x.outstanding===0||seen.has(x.poolId+":"+x.customerId))throw Error("Invalid customer custody.");seen.add(x.poolId+":"+x.customerId);customerBalances.push({poolId:x.poolId,customerId:x.customerId,outstanding:x.outstanding});}
 for(const p of pools)if(customerBalances.filter(x=>x.poolId===p.poolId).reduce((n,x)=>n+x.outstanding,0)!==p.outstanding)throw Error("Customer custody and branch total differ.");
 const events=v.events.map(x=>verifyEvent(x,s));if(events.some(x=>!ids.has(x.poolId))||new Set(events.map(x=>x.eventId)).size!==events.length||new Set(events.map(x=>x.commandId)).size!==events.length)throw Error("Container event history invalid.");
 return {pools,customerBalances,events,hasMore:v.hasMore};
}
export function containerKey(accountId:string,a:SalonActor){return "tradeos.container.pending.v1:"+JSON.stringify([accountId,a.businessId,a.branchId,a.staffId,a.clientId,a.role]);}
export function decodeContainer(raw:string|null,key:string):Command|null{if(raw===null)return null;const bad=()=>{throw Error("Unconfirmed container request invalid. Contact support before another movement.");};if(raw.length>3000)return bad();let v:unknown;try{v=JSON.parse(raw);}catch{return bad();}if(!record(v)||Object.keys(v).length!==2||v.key!==key||!record(v.command))return bad();const c=v.command;if(!id(c.poolId))return bad();if(c.kind==="POOL"&&Object.keys(c).length===5&&code(c.code)&&text(c.label,80)&&count(c.initialUsable))return c as unknown as Command;if(c.kind==="MOVE"&&Object.keys(c).length===8&&kind(c.movement)&&id(c.commandId)&&(isCustomerMovement(c.movement)?id(c.customerId):c.customerId===null)&&count(c.quantity)&&c.quantity>0&&text(c.note,250)&&c.physicalConfirmed===true)return c as unknown as Command;return bad();}
export function saveContainer(storage:Pick<Storage,"getItem"|"setItem">,key:string,command:Command){const raw=JSON.stringify({key,command});decodeContainer(raw,key);const old=storage.getItem(key);if(old!==null&&old!==raw)throw Error("Another container movement awaits confirmation.");storage.setItem(key,raw);if(storage.getItem(key)!==raw)throw Error("Container recovery unavailable.");}
export function clearContainer(storage:Pick<Storage,"getItem"|"removeItem">,key:string,command:Command){if(storage.getItem(key)!==JSON.stringify({key,command}))throw Error("Container recovery changed.");storage.removeItem(key);if(storage.getItem(key)!==null)throw Error("Container recovery could not be cleared.");}
export function confirmContainer(v:unknown,c:Command,a:SalonActor){
 if(!record(v)||typeof v.replayed!=="boolean")throw Error("Container confirmation unavailable.");const p=verifyPool(v.pool,a);if(p.poolId!==c.poolId)throw Error("Pool confirmation differs.");
 if(c.kind==="POOL"){if(v.createdBy!==a.staffId||p.code!==c.code||p.label!==c.label||p.initialUsable!==c.initialUsable)throw Error("Pool identity differs.");}
 else{const e=verifyEvent(v.event,a);if(e.poolId!==c.poolId||e.customerId!==c.customerId||e.commandId!==c.commandId||e.actorStaffId!==a.staffId||e.kind!==c.movement||e.quantity!==c.quantity||e.note!==c.note)throw Error("Container movement confirmation differs.");}
 return {pool:p,replayed:v.replayed};
}
