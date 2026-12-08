import type {SalonActor} from "./salon-workspace-model";
type Scope={businessId:string;branchId:string};
export type Tip=Scope&{receiptId:string;bookingId:string;staffId:string;actorStaffId:string;moneyAccountId:string;commandId:string;currencyCode:string;amountMinor:number;note:string;occurredAt:string;payoutId:string|null;payoutActorStaffId:string|null;payoutCommandId:string|null;payoutNote:string|null;paidAt:string|null};
export type Command={kind:"RECEIVE";bookingId:string;moneyAccountId:string;commandId:string;amountMinor:number;note:string;physicalConfirmed:true}|{kind:"PAY";receiptId:string;commandId:string;expectedAmountMinor:number;note:string;physicalConfirmed:true};
const rec=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const id=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const money=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;
const note=(v:unknown):v is string=>typeof v==="string"&&v.trim()===v&&v.length>0&&v.length<=500&&!/[\u0000-\u001f\u007f]/.test(v);
const time=(v:unknown):v is string=>typeof v==="string"&&Number.isFinite(Date.parse(v));
const scope=(v:Record<string,unknown>,s:Scope)=>v.businessId===s.businessId&&v.branchId===s.branchId;
export function verifyTip(v:unknown,s:Scope,currency:string):Tip{
 if(!rec(v)||!scope(v,s)||v.currencyCode!==currency||!id(v.receiptId)||!id(v.bookingId)||!id(v.staffId)||!id(v.actorStaffId)||!id(v.moneyAccountId)||!id(v.commandId)||!money(v.amountMinor)||v.amountMinor===0||!note(v.note)||!time(v.occurredAt))throw Error("Invalid tip receipt evidence.");
 if(v.payoutId===null){if(v.payoutActorStaffId!==null||v.payoutCommandId!==null||v.payoutNote!==null||v.paidAt!==null)throw Error("Unexpected tip payout evidence.");}
 else if(!id(v.payoutId)||!id(v.payoutActorStaffId)||v.payoutActorStaffId===v.staffId||!id(v.payoutCommandId)||!note(v.payoutNote)||!time(v.paidAt)||Date.parse(v.paidAt)<Date.parse(v.occurredAt))throw Error("Invalid tip payout evidence.");
 return v as unknown as Tip;
}
export function verifyTipList(v:unknown,s:Scope,currency:string){
 if(!rec(v)||!scope(v,s)||!Array.isArray(v.receipts)||v.receipts.length>100||!Array.isArray(v.totals)||v.totals.length>500||typeof v.hasMore!=="boolean")throw Error("Tip custody unavailable.");
 const receipts=v.receipts.map(x=>verifyTip(x,s,currency)),ids=new Set(receipts.map(x=>x.receiptId));
 if(ids.size!==receipts.length||new Set(receipts.map(x=>x.commandId)).size!==receipts.length)throw Error("Duplicate tip evidence.");
 const totals:{staffId:string;receivedMinor:number;paidMinor:number;liabilityMinor:number}[]=[],staff=new Set<string>();
 for(const x of v.totals){if(!rec(x)||!id(x.staffId)||staff.has(x.staffId)||x.currencyCode!==currency||!money(x.receivedMinor)||!money(x.paidMinor)||!money(x.liabilityMinor)||x.receivedMinor-x.paidMinor!==x.liabilityMinor||x.salesRevenueMinor!==0||x.expenseMinor!==0)throw Error("Tip liability does not reconcile.");staff.add(x.staffId);totals.push({staffId:x.staffId,receivedMinor:x.receivedMinor,paidMinor:x.paidMinor,liabilityMinor:x.liabilityMinor});}
 for(const t of totals){const open=receipts.filter(x=>x.staffId===t.staffId&&x.payoutId===null).reduce((n,x)=>n+BigInt(x.amountMinor),0n);if(open!==BigInt(t.liabilityMinor))throw Error("Outstanding tip receipts do not reconcile.");}
 if(receipts.some(x=>!staff.has(x.staffId)))throw Error("Missing staff custody total.");
 return {receipts,totals,hasMore:v.hasMore};
}
export function tipKey(accountId:string,a:SalonActor){return "tradeos.salon.tip.pending.v1:"+JSON.stringify([accountId,a.businessId,a.branchId,a.staffId,a.clientId,a.role]);}
export function decodeTip(raw:string|null,key:string):Command|null{if(raw===null)return null;const bad=()=>{throw Error("Unconfirmed tip request invalid; contact support.");};if(raw.length>4000)return bad();let v:unknown;try{v=JSON.parse(raw);}catch{return bad();}if(!rec(v)||Object.keys(v).length!==2||v.key!==key||!rec(v.command))return bad();const c=v.command;if(!id(c.commandId)||!note(c.note)||c.physicalConfirmed!==true)return bad();if(c.kind==="RECEIVE"&&Object.keys(c).length===7&&id(c.bookingId)&&id(c.moneyAccountId)&&money(c.amountMinor)&&c.amountMinor>0)return c as unknown as Command;if(c.kind==="PAY"&&Object.keys(c).length===6&&id(c.receiptId)&&money(c.expectedAmountMinor)&&c.expectedAmountMinor>0)return c as unknown as Command;return bad();}
export function saveTip(storage:Pick<Storage,"getItem"|"setItem">,key:string,c:Command){const raw=JSON.stringify({key,command:c});decodeTip(raw,key);const old=storage.getItem(key);if(old!==null&&old!==raw)throw Error("Another tip change awaits confirmation.");storage.setItem(key,raw);if(storage.getItem(key)!==raw)throw Error("Tip recovery unavailable.");}
export function clearTip(storage:Pick<Storage,"getItem"|"removeItem">,key:string,c:Command){if(storage.getItem(key)!==JSON.stringify({key,command:c}))throw Error("Tip recovery changed.");storage.removeItem(key);if(storage.getItem(key)!==null)throw Error("Tip recovery could not be cleared.");}
export function confirmTip(v:unknown,c:Command,a:SalonActor,currency:string){if(!rec(v)||typeof v.replayed!=="boolean")throw Error("Tip confirmation unavailable.");const t=verifyTip(v.receipt,a,currency);if(c.kind==="RECEIVE"?(t.bookingId!==c.bookingId||t.moneyAccountId!==c.moneyAccountId||t.commandId!==c.commandId||t.actorStaffId!==a.staffId||t.amountMinor!==c.amountMinor||t.note!==c.note||(!v.replayed&&t.payoutId!==null)):(t.receiptId!==c.receiptId||t.payoutId===null||t.payoutActorStaffId!==a.staffId||t.payoutCommandId!==c.commandId||t.amountMinor!==c.expectedAmountMinor||t.payoutNote!==c.note))throw Error("Tip confirmation differs.");return {receipt:t,replayed:v.replayed};}
