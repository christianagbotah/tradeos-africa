import type {SalonActor} from "./salon-workspace-model";
export type EarningsScope={businessId:string;branchId:string;from:string;to:string};
export type ServiceCandidate={saleLineId:string;saleId:string;serviceLabel:string;saleCompletedAt:string;currencyCode:string;netMinor:number;revision:number;bookingId:string|null;staffId:string|null;rateBps:number|null};
export type AttributionRequest={saleLineId:string;bookingId:string;commandId:string;expectedRevision:number;rateBps:number;reason:string};
export type PendingAttribution={request:AttributionRequest;staffId:string;saleId:string};
export type EarningsReport=EarningsScope&{scope:"ATTRIBUTED_SERVICE_LINES_ONLY";basis:"NET_SERVICE_REVENUE_AFTER_ACCEPTED_RETURNS";payable:false;totals:{staffId:string;currencyCode:string;serviceNetMinor:number;estimatedCommissionMinor:number;lineCount:number}[];items:{attribution:{saleLineId:string;staffId:string;rateBps:number;revision:number};estimate:{retainedServiceNetMinor:number;estimatedCommissionMinor:number;currencyCode:string;payable:false}}[]};
const id=(x:unknown):x is string=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const integer=(x:unknown,max=Number.MAX_SAFE_INTEGER):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=0&&x<=max;
const plain=(x:unknown):x is Record<string,unknown>=>Boolean(x&&typeof x==="object"&&!Array.isArray(x));
const moneyCode=(x:unknown):x is string=>typeof x==="string"&&/^[A-Z]{3}$/.test(x);
const cleanReason=(x:unknown):x is string=>typeof x==="string"&&x.trim()===x&&x.length>0&&x.length<=500&&!/[\u0000-\u001f\u007f]/.test(x);
export function parseCommissionRate(value:string):number{
 if(!/^(?:0|[1-9]\d?|100)(?:\.\d{1,2})?$/.test(value.trim()))throw new Error("Enter a commission percentage from 0 to 100, with at most two decimals.");
 const [whole,frac=""]=value.trim().split(".");
 const bps=Number(whole)*100+Number(frac.padEnd(2,"0"));
 if(bps>10000)throw new Error("Commission cannot exceed 100%.");
 return bps;
}
export function earningsKey(accountId:string,actor:SalonActor){return "tradeos.salon.earnings.pending.v1:"+JSON.stringify([accountId,actor.businessId,actor.branchId,actor.staffId,actor.clientId,actor.role]);}
export function decodeAttribution(raw:string|null,key:string):PendingAttribution|null{
 if(raw===null)return null;
 const bad=()=>{throw new Error("Unconfirmed earnings recovery is invalid. Contact support before assigning another service.");};
 if(raw.length>6000)return bad();
 let v:unknown;try{v=JSON.parse(raw);}catch{return bad();}
 if(!plain(v)||Object.keys(v).length!==2||v.key!==key||!plain(v.pending))return bad();
 const p=v.pending,r=p.request;
 if(Object.keys(p).length!==3||!id(p.staffId)||!id(p.saleId)||!plain(r)||Object.keys(r).length!==6||!id(r.saleLineId)||!id(r.bookingId)||!id(r.commandId)||!integer(r.expectedRevision,999)||!integer(r.rateBps,10000)||!cleanReason(r.reason))return bad();
 return p as unknown as PendingAttribution;
}
export function saveAttribution(storage:Pick<Storage,"getItem"|"setItem">,key:string,pending:PendingAttribution){
 const raw=JSON.stringify({key,pending});decodeAttribution(raw,key);
 const existing=storage.getItem(key);if(existing!==null&&existing!==raw)throw new Error("Another earnings assignment is awaiting confirmation.");
 storage.setItem(key,raw);if(storage.getItem(key)!==raw)throw new Error("Recovery could not be saved.");
}
export function clearAttribution(storage:Pick<Storage,"getItem"|"removeItem">,key:string,pending:PendingAttribution){
 if(storage.getItem(key)!==JSON.stringify({key,pending}))throw new Error("Recovery changed before confirmation.");
 storage.removeItem(key);if(storage.getItem(key)!==null)throw new Error("Recovery could not be cleared.");
}
export function confirmAttribution(p:PendingAttribution,value:unknown,actor:SalonActor){
 const v=value as {attribution?:Record<string,unknown>;replayed?:boolean}|null,a=v?.attribution,r=p.request;
 if(!a||typeof v?.replayed!=="boolean"||a.businessId!==actor.businessId||a.branchId!==actor.branchId||a.actorStaffId!==actor.staffId||
 a.staffId!==p.staffId||a.saleId!==p.saleId||a.saleLineId!==r.saleLineId||a.bookingId!==r.bookingId||a.commandId!==r.commandId||a.revision!==r.expectedRevision+1||a.rateBps!==r.rateBps||a.reason!==r.reason)throw new Error("Service assignment confirmation could not be verified.");
 return v.replayed;
}
function matchesScope(value:unknown,s:EarningsScope):value is Record<string,unknown>{
 return plain(value)&&value.businessId===s.businessId&&value.branchId===s.branchId&&value.from===s.from&&value.to===s.to;
}
export function validateServiceCandidates(value:unknown,scope:EarningsScope):ServiceCandidate[]{
 if(!matchesScope(value,scope)||!Array.isArray(value.items)||value.items.length>500)throw new Error("Service list could not be verified.");
 const ids=new Set<string>();
 for(const x of value.items){
  if(!plain(x)||!id(x.saleLineId)||!id(x.saleId)||ids.has(x.saleLineId)||typeof x.serviceLabel!=="string"||typeof x.saleCompletedAt!=="string"||!Number.isFinite(Date.parse(x.saleCompletedAt))||!moneyCode(x.currencyCode)||!integer(x.netMinor)||!integer(x.revision,1000)||(x.revision===0?(x.bookingId!==null||x.staffId!==null||x.rateBps!==null):(!id(x.bookingId)||!id(x.staffId)||!integer(x.rateBps,10000))))throw new Error("Invalid service sale evidence.");
  ids.add(x.saleLineId);
 }
 return value.items as ServiceCandidate[];
}
export function validateEarningsReport(value:unknown,scope:EarningsScope):EarningsReport{
 if(!matchesScope(value,scope)||value.payable!==false||value.scope!=="ATTRIBUTED_SERVICE_LINES_ONLY"||value.basis!=="NET_SERVICE_REVENUE_AFTER_ACCEPTED_RETURNS"||!Array.isArray(value.items)||value.items.length>500||!Array.isArray(value.totals))throw new Error("Earnings report could not be verified.");
 const totals=new Map<string,{serviceNetMinor:number;estimatedCommissionMinor:number;lineCount:number}>();
 const seen=new Set<string>();
 for(const item of value.items){
  if(!plain(item)||!plain(item.attribution)||!plain(item.estimate))throw new Error("Invalid earnings line.");
  const a=item.attribution,e=item.estimate;
  if(!id(a.saleLineId)||!id(a.staffId)||seen.has(a.saleLineId)||!integer(a.revision,1000)||a.revision===0||!integer(a.rateBps,10000)||e.payable!==false||!moneyCode(e.currencyCode)||!integer(e.retainedServiceNetMinor)||!integer(e.estimatedCommissionMinor)||e.estimatedCommissionMinor!==Number((BigInt(e.retainedServiceNetMinor)*BigInt(a.rateBps)+5000n)/10000n))throw new Error("Invalid earnings line.");
  seen.add(a.saleLineId);
  const key=a.staffId+":"+e.currencyCode,t=totals.get(key)??{serviceNetMinor:0,estimatedCommissionMinor:0,lineCount:0};
  t.serviceNetMinor+=e.retainedServiceNetMinor;t.estimatedCommissionMinor+=e.estimatedCommissionMinor;t.lineCount++;
  if(!integer(t.serviceNetMinor)||!integer(t.estimatedCommissionMinor))throw new Error("Earnings total exceeds supported precision.");
  totals.set(key,t);
 }
 for(const t of value.totals){
  if(!plain(t)||!id(t.staffId)||!moneyCode(t.currencyCode))throw new Error("Invalid earnings total.");
  const key=t.staffId+":"+t.currencyCode,expected=totals.get(key);
  if(!expected||expected.serviceNetMinor!==t.serviceNetMinor||expected.estimatedCommissionMinor!==t.estimatedCommissionMinor||expected.lineCount!==t.lineCount)throw new Error("Earnings totals do not match service lines.");
  totals.delete(key);
 }
 if(totals.size)throw new Error("Incomplete earnings totals.");
 return value as unknown as EarningsReport;
}
