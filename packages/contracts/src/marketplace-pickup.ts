export interface MarketplaceStockChange {unitId:string;availableQuantity:number;reason:"UNVERIFIED"|"INSUFFICIENT_STOCK"}
/** Accept only server-issued corrections; never silently increase a customer's quantity. */
export function parseMarketplaceStockChanges(value:unknown):MarketplaceStockChange[]{
 if(!Array.isArray(value))return [];
 return value.filter((v):v is MarketplaceStockChange=>!!v&&typeof v==="object"&&typeof v.unitId==="string"&&Number.isInteger(v.availableQuantity)&&v.availableQuantity>=0&&v.availableQuantity<=99&&(v.reason==="UNVERIFIED"||v.reason==="INSUFFICIENT_STOCK"));
}
export function pickupQuantityLimit(value:number|null|undefined){return typeof value==="number"&&Number.isSafeInteger(value)?Math.max(0,Math.min(99,value)):0;}
/** The public limit is capped at 99 per line, not a disclosed physical balance. */
export function pickupAvailabilityLabel(value:number|null|undefined):string{
 const limit=pickupQuantityLimit(value);
 return value==null?"Availability unverified":limit===0?"Out of stock":limit===99?"99+ available (max 99 per request)":limit+" available";
}
export function reconcilePickupQuantities<T extends {unitId:string;quantity:number;maxQuantity:number}>(lines:T[],changes:MarketplaceStockChange[]){
 const limits=new Map(changes.map(c=>[c.unitId,c.availableQuantity]));
 return lines.map(l=>limits.has(l.unitId)?{...l,maxQuantity:limits.get(l.unitId)!,quantity:Math.min(l.quantity,limits.get(l.unitId)!)}:l).filter(l=>l.quantity>0);
}
/** Parse exact two-decimal cash, never round an entered amount. */
export function pickupCashMinor(value:string):number|null{
 const clean=value.trim();if(!/^\d{1,14}(?:\.\d{1,2})?$/.test(clean))return null;
 const [whole,fraction=""]=clean.split(".");const result=BigInt(whole!)*100n+BigInt(fraction.padEnd(2,"0"));return result>0n&&result<=BigInt(Number.MAX_SAFE_INTEGER)?Number(result):null;
}
export type PickupRequestState="REQUESTED"|"ACKNOWLEDGED"|"DECLINED"|"CANCELLED"|"EXPIRED"|"COMPLETED";
export interface PickupRequest {
 id:string;storefrontId:string;storefrontName:string;locality:string;currencyCode:string;subtotalMinor:number;revision:number;state:PickupRequestState;
 createdAt:string;expiresAt:string;updatedAt:string;
 lines:{unitId:string;name:string;unitLabel:string;quantity:number;unitPriceMinor:number;lineTotalMinor:number}[];
 fulfillment:"PICKUP_REQUEST";stockReserved:boolean;stockHoldExpiresAt:string|null;paymentEnabled:false;finalTotalConfirmed:boolean;collection?:{method:"CASH";amountMinor:number;receivedAt:string};
 /** Only present in the authenticated merchant inbox/collection response. Never returned to a buyer. */
 merchantSaleId?:string;
}
export interface PickupRequestInput {
 storefrontId:string;clientRequestId:string;currencyCode:string;
 lines:{unitId:string;quantity:number;expectedPriceMinor:number}[];
}
export interface PickupRequestResponse {request:PickupRequest;replayed?:boolean;saleId?:string}
export interface PickupRequestList {requests:PickupRequest[];stockHoldsEnabled?:boolean;cashCollectionEnabled?:boolean}
export interface PickupRequestSummary {businessId:string;branchId:string;pendingCount:number;checkedAt:string}

/** Durable retry journal: only public listing IDs, quantities and prices.
 * Never persist a login token, name, email, phone or internal merchant ID.
 * A fresh retry requires explicit user action; old entries are lookup-only.
 */
export interface PickupRecoveryRecord {version:1;createdAt:number;input:PickupRequestInput}
const pickupUuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function pickupRecoveryKey(userId:string):string{
 if(!pickupUuid.test(userId))throw Error("Invalid pickup recovery account");
 return "tradeos.pickup-recovery.v1."+userId.toLowerCase();
}
export function decodePickupRecovery(raw:string|null):PickupRecoveryRecord|null{
 if(raw===null)return null;
 if(raw.length>8192)throw Error("Pickup recovery record is invalid");
 let value:unknown;try{value=JSON.parse(raw);}catch{throw Error("Pickup recovery record is invalid");}
 const record=value as Partial<PickupRecoveryRecord>|null;
 const input=record?.input;
 if(!record||record.version!==1||!Number.isSafeInteger(record.createdAt)||record.createdAt!<=0||!input||
  typeof input.storefrontId!=="string"||!pickupUuid.test(input.storefrontId)||typeof input.clientRequestId!=="string"||!pickupUuid.test(input.clientRequestId)||
  typeof input.currencyCode!=="string"||!/^[A-Z]{3}$/.test(input.currencyCode)||!Array.isArray(input.lines)||input.lines.length<1||input.lines.length>20)throw Error("Pickup recovery record is invalid");
 const lines=input.lines.map(l=>{
  if(!l||typeof l.unitId!=="string"||!pickupUuid.test(l.unitId)||!Number.isSafeInteger(l.quantity)||l.quantity<1||l.quantity>99||!Number.isSafeInteger(l.expectedPriceMinor)||l.expectedPriceMinor<0)throw Error("Pickup recovery line is invalid");
  return {unitId:l.unitId,quantity:l.quantity,expectedPriceMinor:l.expectedPriceMinor};
 });
 if(new Set(lines.map(l=>l.unitId.toLowerCase())).size!==lines.length||lines.reduce((n,l)=>n+l.quantity,0)>200||
  !Number.isSafeInteger(lines.reduce((n,l)=>n+l.quantity*l.expectedPriceMinor,0)))throw Error("Pickup recovery total is invalid");
 return {version:1,createdAt:record.createdAt!,input:{storefrontId:input.storefrontId,clientRequestId:input.clientRequestId,currencyCode:input.currencyCode,lines}};
}
export function pickupRetryFresh(record:PickupRecoveryRecord,now=Date.now()):boolean{
 return Number.isSafeInteger(now)&&now>=record.createdAt&&now-record.createdAt<30*60*1000;
}
/** Do not remove the recovery journal for malformed/mismatched success bodies. */
export function pickupMatchesRecovery(request:unknown,record:PickupRecoveryRecord):request is PickupRequest{
 if(!request||typeof request!=="object")return false;
 const r=request as Partial<PickupRequest>,input=record.input;
 if(typeof r.id!=="string"||!pickupUuid.test(r.id)||r.storefrontId!==input.storefrontId||r.currencyCode!==input.currencyCode||
  !["REQUESTED","ACKNOWLEDGED","DECLINED","CANCELLED","EXPIRED","COMPLETED"].includes(r.state??"")||
  r.subtotalMinor!==input.lines.reduce((n,l)=>n+l.quantity*l.expectedPriceMinor,0)||!Array.isArray(r.lines)||r.lines.length!==input.lines.length)return false;
 const found=new Set<string>();
 for(const line of r.lines){
  if(!line||typeof line.unitId!=="string"||found.has(line.unitId))return false;
  const original=input.lines.find(l=>l.unitId===line.unitId);
  if(!original||line.quantity!==original.quantity||line.unitPriceMinor!==original.expectedPriceMinor||line.lineTotalMinor!==original.quantity*original.expectedPriceMinor)return false;
  found.add(line.unitId);
 }
 return true;
}
export interface PickupRecoveryResponse {request:PickupRequest|null}
