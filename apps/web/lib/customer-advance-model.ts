import type {SalonActor} from "./salon-workspace-model";
export type AdvanceScope={businessId:string;branchId:string;customerId:string;currencyCode:string};
export type ReceiptRequest={customerId:string;moneyAccountId:string;commandId:string;expectedRevision:number;amountMinor:number;note:string;cashReceived:true};
export type Receipt=AdvanceScope&{sourceId:string;actorStaffId:string;moneyAccountId:string;commandId:string;expectedRevision:number;revision:number;kind:"RECEIVE";amountMinor:number;liabilityDeltaMinor:number;balanceAfterMinor:number;reason:string;method:"CASH";evidence:"MANUAL_CASH_ATTESTATION";salesRevenueMinor:0;occurredAt:string};
export type AdvanceSummary=AdvanceScope&{revision:number;balanceMinor:number;receivedMinor:number;receipts:Receipt[];hasOlderReceipts:boolean};
const id=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const integer=(v:unknown,max=Number.MAX_SAFE_INTEGER):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0&&v<=max;
const record=(v:unknown):v is Record<string,unknown>=>Boolean(v&&typeof v==="object"&&!Array.isArray(v));
const note=(v:unknown):v is string=>typeof v==="string"&&v.trim()===v&&v.length>0&&v.length<=500&&!/[\u0000-\u001f\u007f]/.test(v);
const sameScope=(v:Record<string,unknown>,s:AdvanceScope)=>v.businessId===s.businessId&&v.branchId===s.branchId&&v.customerId===s.customerId&&v.currencyCode===s.currencyCode;
export function advanceRecoveryKey(accountId:string,a:SalonActor){return "tradeos.customer.advance.pending.v1:"+JSON.stringify([accountId,a.businessId,a.branchId,a.staffId,a.clientId,a.role]);}
export function decodeAdvanceRequest(raw:string|null,key:string):ReceiptRequest|null{
 if(raw===null)return null;
 const bad=()=>{throw new Error("Unconfirmed cash receipt recovery is invalid. Contact support before recording another receipt.");};
 if(raw.length>6000)return bad();
 let v:unknown;try{v=JSON.parse(raw);}catch{return bad();}
 if(!record(v)||Object.keys(v).length!==2||v.key!==key||!record(v.request))return bad();
 const r=v.request;
 if(Object.keys(r).length!==7||!id(r.customerId)||!id(r.moneyAccountId)||!id(r.commandId)||!integer(r.expectedRevision,9999)||!integer(r.amountMinor)||r.amountMinor===0||!note(r.note)||r.cashReceived!==true)return bad();
 return r as unknown as ReceiptRequest;
}
export function saveAdvanceRequest(storage:Pick<Storage,"getItem"|"setItem">,key:string,request:ReceiptRequest){
 const raw=JSON.stringify({key,request});decodeAdvanceRequest(raw,key);
 const prior=storage.getItem(key);if(prior!==null&&prior!==raw)throw new Error("Another cash receipt is awaiting confirmation.");
 storage.setItem(key,raw);if(storage.getItem(key)!==raw)throw new Error("Receipt recovery could not be saved.");
}
export function clearAdvanceRequest(storage:Pick<Storage,"getItem"|"removeItem">,key:string,request:ReceiptRequest){
 if(storage.getItem(key)!==JSON.stringify({key,request}))throw new Error("Receipt recovery changed before confirmation.");
 storage.removeItem(key);if(storage.getItem(key)!==null)throw new Error("Receipt recovery could not be cleared.");
}
export function verifiedReceipt(v:unknown,s:AdvanceScope):Receipt{
 if(!record(v)||!sameScope(v,s)||!id(v.sourceId)||!id(v.actorStaffId)||!id(v.moneyAccountId)||!id(v.commandId)||!integer(v.expectedRevision,9999)||v.revision!==v.expectedRevision+1||
 v.kind!=="RECEIVE"||!integer(v.amountMinor)||v.amountMinor===0||v.liabilityDeltaMinor!==v.amountMinor||!integer(v.balanceAfterMinor)||v.balanceAfterMinor<v.amountMinor||
 !note(v.reason)||v.method!=="CASH"||v.evidence!=="MANUAL_CASH_ATTESTATION"||v.salesRevenueMinor!==0||typeof v.occurredAt!=="string"||!Number.isFinite(Date.parse(v.occurredAt)))throw new Error("Cash receipt could not be verified.");
 return v as unknown as Receipt;
}
export function confirmAdvanceReceipt(value:unknown,r:ReceiptRequest,a:SalonActor,currencyCode:string){
 if(!record(value)||typeof value.replayed!=="boolean")throw new Error("Receipt confirmation unavailable.");
 const receipt=verifiedReceipt(value.receipt,{businessId:a.businessId,branchId:a.branchId,customerId:r.customerId,currencyCode});
 if(receipt.actorStaffId!==a.staffId||receipt.moneyAccountId!==r.moneyAccountId||receipt.commandId!==r.commandId||receipt.expectedRevision!==r.expectedRevision||receipt.amountMinor!==r.amountMinor||receipt.reason!==r.note)throw new Error("Receipt confirmation differs from original request.");
 return {receipt,replayed:value.replayed};
}
export function verifiedAdvanceSummary(value:unknown,s:AdvanceScope):AdvanceSummary{
 if(!record(value)||!sameScope(value,s)||!integer(value.revision,10000)||!integer(value.balanceMinor)||value.receivedMinor!==value.balanceMinor||!Array.isArray(value.receipts)||value.receipts.length!==Math.min(value.revision,100)||value.hasOlderReceipts!==(value.revision>100))throw new Error("Advance liability could not be verified.");
 let balance=value.balanceMinor,revision=value.revision;
 const seen=new Set<string>();
 for(const row of value.receipts){
  const r=verifiedReceipt(row,s);
  if(r.revision!==revision||r.balanceAfterMinor!==balance||seen.has(r.sourceId)||r.amountMinor>balance)throw new Error("Receipt history does not reconcile.");
  seen.add(r.sourceId);balance-=r.amountMinor;revision--;
 }
 if(revision===0&&balance!==0)throw new Error("Advance balance does not match receipts.");
 return value as unknown as AdvanceSummary;
}
