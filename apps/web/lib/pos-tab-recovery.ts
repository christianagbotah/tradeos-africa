import type {QueuedMutation} from "@tradeos/client-core/sync-runtime";
type Scope={businessId:string;branchId:string;clientId:string;staffId:string;role:string};
export function tabCheckoutKey(s:Scope){return "tradeos.pos.tab.pending.v1:"+JSON.stringify([s.businessId,s.branchId,s.clientId,s.staffId,s.role]);}
const obj=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==="object"&&!Array.isArray(x);
const id=(x:unknown):x is string=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
export function readTabCheckout(storage:Pick<Storage,"getItem">,s:Scope):QueuedMutation|null{
 const raw=storage.getItem(tabCheckoutKey(s));if(raw===null)return null;
 const bad=()=>{throw Error("Unconfirmed tab sale evidence invalid. Contact support before another sale.");};
 if(raw.length>200000)return bad();let v:unknown;try{v=JSON.parse(raw);}catch{return bad();}
 if(!obj(v)||v.businessId!==s.businessId||v.branchId!==s.branchId||v.clientId!==s.clientId||typeof v.clientMutationId!=="string"||!v.clientMutationId||v.clientMutationId.length>200||v.mutationType!=="SALE_CREATE"||typeof v.occurredAt!=="string"||!Number.isFinite(Date.parse(v.occurredAt))||!obj(v.payload))return bad();
 const p=v.payload;if(!id(p.barTabId)||!id(p.customerId)||p.paymentMethod!=="CUSTOMER_CREDIT"||p.payments!==undefined||p.paymentProvider!==undefined||!Array.isArray(p.lines)||!p.lines.length||p.lines.length>1000||p.lines.some(l=>!obj(l)||!id(l.itemId)||typeof l.saleUnitCode!=="string"||typeof l.quantity!=="number"||!Number.isFinite(l.quantity)||l.quantity<=0||typeof l.expectedUnitPriceMinor!=="number"||!Number.isSafeInteger(l.expectedUnitPriceMinor)||l.expectedUnitPriceMinor<0))return bad();
 return v as unknown as QueuedMutation;
}
export function saveTabCheckout(storage:Pick<Storage,"getItem"|"setItem">,s:Scope,m:QueuedMutation){
 const key=tabCheckoutKey(s),raw=JSON.stringify(m),prior=storage.getItem(key);
 if(prior!==null&&prior!==raw)throw Error("An earlier tab sale awaits confirmation.");
 storage.setItem(key,raw);if(storage.getItem(key)!==raw||!readTabCheckout(storage,s))throw Error("Tab sale recovery unavailable.");
}
export function clearTabCheckout(storage:Pick<Storage,"getItem"|"removeItem">,s:Scope,m:QueuedMutation){
 const key=tabCheckoutKey(s);if(storage.getItem(key)!==JSON.stringify(m))throw Error("Pending tab sale changed.");
 storage.removeItem(key);if(storage.getItem(key)!==null)throw Error("Could not clear confirmed tab sale.");
}
export function confirmTabCheckout(v:unknown,m:QueuedMutation){
 if(!obj(v)||!Array.isArray(v.mutationResults)||v.mutationResults.length!==1)throw Error("Tab sale acknowledgement unavailable.");
 const r=v.mutationResults[0];if(!obj(r)||r.clientMutationId!==m.clientMutationId)throw Error("Tab sale acknowledgement mismatch.");
 if(r.status==="REJECTED")return {status:"REJECTED" as const,message:typeof r.errorMessage==="string"?r.errorMessage:"Original tab sale rejected."};
 if(r.status!=="APPLIED"||!obj(r.result)||r.result.status!=="COMPLETED"||!id(r.result.saleId)||r.result.barTabId!==(m.payload as Record<string,unknown>).barTabId||typeof r.result.totalMinor!=="number"||!Number.isSafeInteger(r.result.totalMinor)||r.result.totalMinor<=0)throw Error("Original tab sale still awaits confirmation.");
 return {status:"APPLIED" as const,saleId:r.result.saleId,totalMinor:r.result.totalMinor};
}
