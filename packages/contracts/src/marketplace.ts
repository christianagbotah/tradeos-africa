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
