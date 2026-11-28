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
