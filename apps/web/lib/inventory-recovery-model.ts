import type {SalonActor} from "./salon-workspace-model";
type Scope={businessId:string;branchId:string};
export type RecoveryRequest={itemId:string;commandId:string;sourceLocation:"QUARANTINE"|"DAMAGED";inputKg:number;recoveredKg:number;packingExpenseId:string|null;note:string;approved:true};
export type Recovery=Scope&Omit<RecoveryRequest,"approved">&{recoveryId:string;actorStaffId:string;wasteKg:number;inputValueMinor:number;recoveredValueMinor:number;lossMinor:number;packingExpenseMinor:number;currencyCode:string;occurredAt:string};
export type RecoveryItem={itemId:string;name:string;quarantineKg:number;damagedKg:number};
export type PackingExpense={expenseId:string;amountMinor:number;currencyCode:string;description:string|null;occurredAt:string};
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const id=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const amount=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;
const kg=(v:unknown):v is number=>typeof v==="number"&&Number.isFinite(v)&&v>=0&&v<=Number.MAX_SAFE_INTEGER/1e8&&Math.round(v*1e8)/1e8===v;
const weight=(n:number)=>BigInt(Math.round(n*1e8));
const note=(v:unknown):v is string=>typeof v==="string"&&v.trim()===v&&v.length>0&&v.length<=500&&!/[\u0000-\u001f\u007f]/.test(v);
const time=(v:unknown):v is string=>typeof v==="string"&&Number.isFinite(Date.parse(v));
const scoped=(v:Record<string,unknown>,s:Scope)=>v.businessId===s.businessId&&v.branchId===s.branchId;
export function parseRecoveryWeight(raw:string){if(!/^\d+(?:\.\d{1,8})?$/.test(raw.trim()))return null;const n=Number(raw);return kg(n)?n:null;}
function validRequest(v:unknown):v is RecoveryRequest{return record(v)&&Object.keys(v).length===8&&id(v.itemId)&&id(v.commandId)&&(v.sourceLocation==="QUARANTINE"||v.sourceLocation==="DAMAGED")&&kg(v.inputKg)&&v.inputKg>0&&kg(v.recoveredKg)&&v.recoveredKg<=v.inputKg&&(v.packingExpenseId===null||id(v.packingExpenseId))&&note(v.note)&&v.approved===true;}
export function recoveryKey(accountId:string,a:SalonActor){return "tradeos.inventory.recovery.pending.v1:"+JSON.stringify([accountId,a.businessId,a.branchId,a.staffId,a.clientId,a.role]);}
export function decodeRecovery(raw:string|null,key:string):RecoveryRequest|null{if(raw===null)return null;const bad=()=>{throw Error("Unconfirmed recovery evidence is invalid; contact support before another recovery.");};if(raw.length>4000)return bad();let v:unknown;try{v=JSON.parse(raw);}catch{return bad();}if(!record(v)||Object.keys(v).length!==2||v.key!==key||!validRequest(v.request))return bad();return v.request;}
export function saveRecovery(storage:Pick<Storage,"getItem"|"setItem">,key:string,request:RecoveryRequest){const raw=JSON.stringify({key,request});decodeRecovery(raw,key);const prior=storage.getItem(key);if(prior!==null&&prior!==raw)throw Error("Another recovery awaits confirmation.");storage.setItem(key,raw);if(storage.getItem(key)!==raw)throw Error("Recovery could not be saved.");}
export function clearRecovery(storage:Pick<Storage,"getItem"|"removeItem">,key:string,request:RecoveryRequest){if(storage.getItem(key)!==JSON.stringify({key,request}))throw Error("Recovery evidence changed.");storage.removeItem(key);if(storage.getItem(key)!==null)throw Error("Recovery evidence could not be cleared.");}
export function verifyRecovery(v:unknown,s:Scope,currency:string):Recovery{
 if(!record(v)||!scoped(v,s)||v.currencyCode!==currency||!id(v.recoveryId)||!id(v.actorStaffId)||!id(v.commandId)||!id(v.itemId)||(v.sourceLocation!=="QUARANTINE"&&v.sourceLocation!=="DAMAGED")||!kg(v.inputKg)||v.inputKg===0||!kg(v.recoveredKg)||!kg(v.wasteKg)||weight(v.inputKg)!==weight(v.recoveredKg)+weight(v.wasteKg)||!amount(v.inputValueMinor)||!amount(v.recoveredValueMinor)||!amount(v.lossMinor)||BigInt(v.inputValueMinor)!==BigInt(v.recoveredValueMinor)+BigInt(v.lossMinor)||!amount(v.packingExpenseMinor)||!(v.packingExpenseId===null?v.packingExpenseMinor===0:id(v.packingExpenseId)&&v.packingExpenseMinor>0)||!note(v.note)||!time(v.occurredAt)||(!v.recoveredKg&&v.recoveredValueMinor!==0)||(!v.wasteKg&&v.lossMinor!==0))throw Error("Recovery evidence does not reconcile.");
 return v as unknown as Recovery;
}
export function verifyRecoveryList(v:unknown,s:Scope,currency:string){
 if(!record(v)||!scoped(v,s)||!Array.isArray(v.items)||v.items.length>500||!Array.isArray(v.recoveries)||v.recoveries.length>100||!Array.isArray(v.packingExpenses)||v.packingExpenses.length>100||typeof v.hasMore!=="boolean"||typeof v.hasOlderExpenses!=="boolean")throw Error("Recovery list unavailable.");
 const ids=new Set<string>();for(const i of v.items){if(!record(i)||!id(i.itemId)||ids.has(i.itemId)||typeof i.name!=="string"||!kg(i.quarantineKg)||!kg(i.damagedKg))throw Error("Invalid measured stock evidence.");ids.add(i.itemId);}
 const recoveries=v.recoveries.map(r=>verifyRecovery(r,s,currency));if(new Set(recoveries.map(r=>r.recoveryId)).size!==recoveries.length)throw Error("Duplicate recovery evidence.");
 const expenses=new Set<string>();for(const e of v.packingExpenses){if(!record(e)||!id(e.expenseId)||expenses.has(e.expenseId)||!amount(e.amountMinor)||e.amountMinor===0||e.currencyCode!==currency||!(e.description===null||typeof e.description==="string")||!time(e.occurredAt))throw Error("Invalid packing expense evidence.");expenses.add(e.expenseId);}
 return {items:v.items as RecoveryItem[],recoveries,packingExpenses:v.packingExpenses as PackingExpense[],hasMore:v.hasMore,hasOlderExpenses:v.hasOlderExpenses};
}
export function confirmRecovery(v:unknown,r:RecoveryRequest,a:SalonActor,currency:string){if(!record(v)||typeof v.replayed!=="boolean")throw Error("Recovery confirmation unavailable.");const e=verifyRecovery(v.recovery,a,currency);if(e.actorStaffId!==a.staffId||e.itemId!==r.itemId||e.commandId!==r.commandId||e.sourceLocation!==r.sourceLocation||e.inputKg!==r.inputKg||e.recoveredKg!==r.recoveredKg||e.packingExpenseId!==r.packingExpenseId||e.note!==r.note)throw Error("Recovery confirmation differs from original request.");return {recovery:e,replayed:v.replayed};}
