export const MARKETPLACE_CATEGORIES=[
 ["FOOD","Local food"],["GROCERIES","Groceries"],["ELECTRICAL","Electricals"],["ELECTRONICS","Electronics"],
 ["CAR_WASH","Car wash"],["LAUNDRY","Laundry"],["SALON","Salon & barber"],["HARDWARE","Hardware"],
 ["REPAIRS","Repairs"],["OTHER","Other"]
] as const;
export type MarketplaceCategory=typeof MARKETPLACE_CATEGORIES[number][0];
export interface PublicStorefront {
 id:string;name:string;category:string;locality:string;description:string;currencyCode:string;
 pickup:boolean;delivery:boolean;visit:boolean;updatedAt:string;
}
export interface PublicStorefrontUnit {id:string;name:string;unitLabel:string;kind:string;priceMinor:number}
export interface MerchantStorefront extends PublicStorefront{
 revision:number;state:"DRAFT"|"PENDING"|"PUBLISHED"|"REJECTED"|"PAUSED";
 units:(PublicStorefrontUnit&{itemId:string;unitCode:string})[];
}
export interface MarketplaceSearchResponse {storefronts:PublicStorefront[];nextCursor:string|null}
export interface MarketplaceDetailResponse {storefront:PublicStorefront;units:PublicStorefrontUnit[];availability:"CONFIRM_WITH_VENDOR";orderingEnabled:false}
export interface MerchantStorefrontResponse {storefront:MerchantStorefront|null}
