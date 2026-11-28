export interface MarketplaceStockChange {unitId:string;availableQuantity:number;reason:"UNVERIFIED"|"INSUFFICIENT_STOCK"}
export type PickupRequestState="REQUESTED"|"ACKNOWLEDGED"|"DECLINED"|"CANCELLED"|"EXPIRED";
export interface PickupRequest {
 id:string;storefrontId:string;storefrontName:string;locality:string;currencyCode:string;subtotalMinor:number;revision:number;state:PickupRequestState;
 createdAt:string;expiresAt:string;updatedAt:string;
 lines:{unitId:string;name:string;unitLabel:string;quantity:number;unitPriceMinor:number;lineTotalMinor:number}[];
 fulfillment:"PICKUP_REQUEST";stockReserved:boolean;stockHoldExpiresAt:string|null;paymentEnabled:false;finalTotalConfirmed:false;
}
export interface PickupRequestInput {
 storefrontId:string;clientRequestId:string;currencyCode:string;
 lines:{unitId:string;quantity:number;expectedPriceMinor:number}[];
}
export interface PickupRequestResponse {request:PickupRequest;replayed?:boolean}
export interface PickupRequestList {requests:PickupRequest[];stockHoldsEnabled?:boolean}
export interface PickupRequestSummary {businessId:string;branchId:string;pendingCount:number;checkedAt:string}
