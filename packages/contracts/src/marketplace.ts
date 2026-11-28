export const MARKETPLACE_CATEGORIES=[
 ["FOOD","Local food"],["GROCERIES","Groceries"],["ELECTRICAL","Electricals"],["ELECTRONICS","Electronics"],
 ["CAR_WASH","Car wash"],["LAUNDRY","Laundry"],["SALON","Salon & barber"],["HARDWARE","Hardware"],
 ["REPAIRS","Repairs"],["OTHER","Other"]
] as const;
export type MarketplaceCategory=typeof MARKETPLACE_CATEGORIES[number][0];
export interface PublicStorefront {
 id:string;name:string;category:string;locality:string;description:string;currencyCode:string;
 pickup:boolean;delivery:boolean;visit:boolean;updatedAt:string;distanceKm?:number;
}
export interface PublicStorefrontUnit {id:string;name:string;unitLabel:string;kind:string;priceMinor:number;availableQuantity?:number|null}
export interface MerchantStorefront extends PublicStorefront{
 location?:{latitude:number;longitude:number}|null;
 revision:number;state:"DRAFT"|"PENDING"|"PUBLISHED"|"REJECTED"|"PAUSED";
 units:(PublicStorefrontUnit&{itemId:string;unitCode:string})[];
}
export interface MarketplaceSearchResponse {storefronts:PublicStorefront[];nextCursor:string|null;distanceType?:"APPROXIMATE_STRAIGHT_LINE"}
export interface MarketplaceDetailResponse {storefront:PublicStorefront;units:PublicStorefrontUnit[];availability:"CONFIRM_WITH_VENDOR";orderingEnabled:false}
export interface MerchantStorefrontResponse {storefront:MerchantStorefront|null}
export const DELIVERY_VEHICLE_TYPES=["BICYCLE","MOTORBIKE","TRICYCLE","CAR","VAN","TRUCK","ON_FOOT"] as const;
export type DeliveryVehicleType=typeof DELIVERY_VEHICLE_TYPES[number];
export type DeliveryAvailability="OFF_DUTY"|"AVAILABLE"|"UNAVAILABLE";
export interface DeliveryRider {id:string;staffId:string;displayName:string;vehicleType:DeliveryVehicleType;serviceArea:string;enabled:boolean;eligible:boolean;availability:DeliveryAvailability;availabilityExpiresAt:string|null;revision:number;updatedAt:string}
export interface DeliveryRosterResponse {riders:DeliveryRider[];dispatchEnabled:false}
export interface DeliveryRiderResponse {rider:DeliveryRider;dispatchEnabled:false}

/** Non-binding enquiry only, never a delivery order or a final payable total. */
export type DeliveryQuoteState="REQUESTED"|"QUOTED"|"DECLINED"|"CANCELLED"|"EXPIRED";
export interface DeliveryQuoteInput {
 storefrontId:string;clientRequestId:string;currencyCode:string;
 destinationLocality:string;shareLocalityConsent:true;
 lines:{unitId:string;quantity:number;expectedPriceMinor:number}[];
}
export interface DeliveryQuote {
 id:string;storefrontId:string;storefrontName:string;destinationLocality:string;currencyCode:string;
 listedSubtotalMinor:number;deliveryMinor:number|null;estimatedSubtotalWithDeliveryMinor:number|null;
 revision:number;state:DeliveryQuoteState;createdAt:string;expiresAt:string;updatedAt:string;
 lines:{unitId:string;name:string;unitLabel:string;quantity:number;unitPriceMinor:number;lineTotalMinor:number}[];
 fulfillment:"DELIVERY_QUOTE";binding:false;stockReserved:false;paymentEnabled:false;dispatchEnabled:false;
}
export interface DeliveryQuoteResponse {quote:DeliveryQuote;replayed?:boolean}
export interface DeliveryQuoteList {quotes:DeliveryQuote[]}
export interface DeliveryQuoteCapabilities {deliveryQuotesEnabled:boolean;orderingEnabled:false;dispatchEnabled:false;paymentEnabled:false}
export type DeliveryQuoteDecision={expectedRevision:number;decision:"QUOTED";deliveryMinor:number}|{expectedRevision:number;decision:"DECLINED"};

/** Lookup-only journal. Never persist destination community, credentials or contact details. */
export interface DeliveryQuoteRecovery {version:1;clientRequestId:string;storefrontId:string;createdAt:number}
export interface DeliveryQuoteRecoveryResponse {quote:DeliveryQuote|null;clientRequestId:string}
const quoteUuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function deliveryQuoteRecoveryKey(userId:string){
 if(!quoteUuid.test(userId))throw Error("Invalid quotation account");
 return "tradeos.delivery-quote-recovery.v1."+userId.toLowerCase();
}
export function decodeDeliveryQuoteRecovery(raw:string|null):DeliveryQuoteRecovery|null{
 if(raw===null)return null;
 if(raw.length>1024)throw Error("Invalid quotation recovery reference");
 let value:unknown;try{value=JSON.parse(raw);}catch{throw Error("Invalid quotation recovery reference");}
 const r=value as Partial<DeliveryQuoteRecovery>|null;
 if(!r||r.version!==1||typeof r.clientRequestId!=="string"||!quoteUuid.test(r.clientRequestId)||typeof r.storefrontId!=="string"||!quoteUuid.test(r.storefrontId)||!Number.isSafeInteger(r.createdAt)||r.createdAt!<=0)throw Error("Invalid quotation recovery reference");
 return {version:1,clientRequestId:r.clientRequestId.toLowerCase(),storefrontId:r.storefrontId.toLowerCase(),createdAt:r.createdAt!};
}
export function isDeliveryQuote(value:unknown):value is DeliveryQuote{
 if(!value||typeof value!=="object")return false;
 const q=value as Partial<DeliveryQuote>;
 if(typeof q.id!=="string"||!quoteUuid.test(q.id)||typeof q.storefrontId!=="string"||!quoteUuid.test(q.storefrontId)||q.fulfillment!=="DELIVERY_QUOTE"||q.binding!==false||q.stockReserved!==false||q.paymentEnabled!==false||q.dispatchEnabled!==false||!["REQUESTED","QUOTED","DECLINED","CANCELLED","EXPIRED"].includes(q.state??"")||!Number.isSafeInteger(q.revision)||q.revision!<1||typeof q.currencyCode!=="string"||! /^[A-Z]{3}$/.test(q.currencyCode)||!Number.isSafeInteger(q.listedSubtotalMinor)||q.listedSubtotalMinor!<0||!Array.isArray(q.lines)||!q.lines.length||q.lines.length>20)return false;
 const seen=new Set<string>();let total=0;
 for(const l of q.lines){if(!l||typeof l.unitId!=="string"||!quoteUuid.test(l.unitId)||seen.has(l.unitId)||!Number.isSafeInteger(l.quantity)||l.quantity<1||l.quantity>99||!Number.isSafeInteger(l.unitPriceMinor)||l.unitPriceMinor<0||!Number.isSafeInteger(l.lineTotalMinor)||l.lineTotalMinor!==l.quantity*l.unitPriceMinor)return false;seen.add(l.unitId);total+=l.lineTotalMinor;}
 if(!Number.isSafeInteger(total)||total!==q.listedSubtotalMinor)return false;
 if(q.state==="QUOTED")return Number.isSafeInteger(q.deliveryMinor)&&q.deliveryMinor!>=0&&Number.isSafeInteger(q.estimatedSubtotalWithDeliveryMinor)&&q.estimatedSubtotalWithDeliveryMinor===total+q.deliveryMinor!;
 return q.deliveryMinor===null&&q.estimatedSubtotalWithDeliveryMinor===null;
}
export function deliveryQuoteMatchesInput(q:unknown,input:DeliveryQuoteInput):q is DeliveryQuote{
 return isDeliveryQuote(q)&&q.storefrontId===input.storefrontId&&q.currencyCode===input.currencyCode&&q.destinationLocality===input.destinationLocality&&q.lines.length===input.lines.length&&input.lines.every(l=>q.lines.some(x=>x.unitId===l.unitId&&x.quantity===l.quantity&&x.unitPriceMinor===l.expectedPriceMinor));
}
export function deliveryQuoteMatchesRecovery(value:unknown,record:DeliveryQuoteRecovery):value is DeliveryQuoteRecoveryResponse&{quote:DeliveryQuote}{
 if(!value||typeof value!=="object")return false;
 const r=value as Partial<DeliveryQuoteRecoveryResponse>;
 return r.clientRequestId===record.clientRequestId&&isDeliveryQuote(r.quote)&&r.quote.storefrontId===record.storefrontId;
}
export function deliveryEstimateMinor(value:string):number|null{
 const clean=value.trim();if(!/^\d{1,14}(?:\.\d{1,2})?$/.test(clean))return null;
 const [whole,fraction=""]=clean.split("."),n=BigInt(whole!)*100n+BigInt(fraction.padEnd(2,"0"));return n<=BigInt(Number.MAX_SAFE_INTEGER)?Number(n):null;
}

/** A buyer's explicit estimate acceptance with temporary shared stock hold.
 * Not a tax-inclusive final total, sale, merchant confirmation or dispatch job. */
export interface DeliveryOrderRequestInput {
 quoteId:string;expectedQuoteRevision:number;clientRequestId:string;currencyCode:string;
 expectedEstimateMinor:number;confirmEstimateAndTemporaryHold:true;
}
export type DeliveryOrderRequestState="REQUESTED"|"CANCELLED"|"DECLINED"|"EXPIRED";
export interface DeliveryOrderRequest {
 id:string;quoteId:string;quoteRevision:number;storefrontId:string;storefrontName:string;destinationLocality:string;currencyCode:string;
 listedSubtotalMinor:number;deliveryMinor:number;acceptedEstimateMinor:number;
 revision:number;state:DeliveryOrderRequestState;createdAt:string;expiresAt:string;updatedAt:string;
 lines:DeliveryQuote["lines"];fulfillment:"DELIVERY_ORDER_REQUEST";stockReserved:boolean;
 finalTotalConfirmed:false;merchantConfirmed:false;dispatchEnabled:false;paymentEnabled:false;
}
export interface DeliveryOrderRequestResponse {order:DeliveryOrderRequest;replayed?:boolean}
export interface DeliveryOrderRequestList {orders:DeliveryOrderRequest[]}
export interface DeliveryOrderRecoveryResponse {order:DeliveryOrderRequest|null;clientRequestId:string}
export interface DeliveryOrderCapabilities {deliveryOrderRequestsEnabled:boolean;finalTotalConfirmed:false;dispatchEnabled:false;paymentEnabled:false}

export interface DeliveryOrderRecovery {version:1;clientRequestId:string;quoteId:string;createdAt:number}
export function deliveryOrderRecoveryKey(userId:string){if(!quoteUuid.test(userId))throw Error("Invalid delivery account");return "tradeos.delivery-order-recovery.v1."+userId.toLowerCase();}
export function decodeDeliveryOrderRecovery(raw:string|null):DeliveryOrderRecovery|null{
 if(raw===null)return null;if(raw.length>1024)throw Error("Invalid order recovery reference");
 let r:Partial<DeliveryOrderRecovery>|null;try{r=JSON.parse(raw);}catch{throw Error("Invalid order recovery reference");}
 if(!r||r.version!==1||typeof r.clientRequestId!=="string"||!quoteUuid.test(r.clientRequestId)||typeof r.quoteId!=="string"||!quoteUuid.test(r.quoteId)||!Number.isSafeInteger(r.createdAt)||r.createdAt!<=0)throw Error("Invalid order recovery reference");
 return {version:1,clientRequestId:r.clientRequestId.toLowerCase(),quoteId:r.quoteId.toLowerCase(),createdAt:r.createdAt!};
}
export function isDeliveryOrder(value:unknown):value is DeliveryOrderRequest{
 if(!value||typeof value!=="object")return false;
 const o=value as DeliveryOrderRequest;
 return typeof o.quoteId==="string"&&quoteUuid.test(o.quoteId)&&Number.isSafeInteger(o.quoteRevision)&&o.quoteRevision>0&&o.fulfillment==="DELIVERY_ORDER_REQUEST"&&o.finalTotalConfirmed===false&&o.merchantConfirmed===false&&o.dispatchEnabled===false&&o.paymentEnabled===false&&["REQUESTED","CANCELLED","DECLINED","EXPIRED"].includes(o.state)&&typeof o.stockReserved==="boolean"&&(o.state==="REQUESTED"||!o.stockReserved)&&Number.isSafeInteger(o.deliveryMinor)&&o.deliveryMinor>=0&&Number.isSafeInteger(o.acceptedEstimateMinor)&&o.acceptedEstimateMinor===o.listedSubtotalMinor+o.deliveryMinor&&typeof o.expiresAt==="string"&&Number.isFinite(Date.parse(o.expiresAt))&&isDeliveryQuote({...o,fulfillment:"DELIVERY_QUOTE",binding:false,stockReserved:false,state:"QUOTED",estimatedSubtotalWithDeliveryMinor:o.acceptedEstimateMinor});
}
export function deliveryOrderMatchesInput(value:unknown,input:DeliveryOrderRequestInput):value is DeliveryOrderRequest{
 return isDeliveryOrder(value)&&value.quoteId===input.quoteId&&value.quoteRevision===input.expectedQuoteRevision&&value.currencyCode===input.currencyCode&&value.acceptedEstimateMinor===input.expectedEstimateMinor;
}
export function deliveryOrderMatchesRecovery(value:unknown,record:DeliveryOrderRecovery):value is DeliveryOrderRecoveryResponse&{order:DeliveryOrderRequest}{
 if(!value||typeof value!=="object")return false;const r=value as Partial<DeliveryOrderRecoveryResponse>;
 return r.clientRequestId===record.clientRequestId&&isDeliveryOrder(r.order)&&r.order.quoteId===record.quoteId;
}
