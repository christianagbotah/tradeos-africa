/**
 * Pure quote arithmetic. This module does not authorize checkout, provider
 * collection, settlement, reservations or live dispatch. The server must
 * supply reviewed tariff/commission policy and verified route evidence.
 */
export type DeliveryVehicle="MOTORBIKE"|"CAR"|"TRUCK";
export type DeliveryRoute=
 | {kind:"ROAD_ROUTE";distanceMeters:number;routeReference:string}
 | {kind:"FIXED_ZONE";zoneId:string};
export interface DeliveryTariff {
 id:string;revision:number;currencyCode:string;vehicle:DeliveryVehicle;
 maxWeightGrams:number;minimumMinor:number;baseMinor:number;perKmMinor:number;
 maxRoadDistanceMeters:number;fixedZones:Readonly<Record<string,number>>;
}
export class MarketplaceQuoteError extends Error{
 constructor(message:string,readonly code:string){super(message);}
}
function reject(message:string,code="MARKETPLACE_QUOTE_INVALID"):never{throw new MarketplaceQuoteError(message,code);}
function bounded(value:unknown,max=Number.MAX_SAFE_INTEGER,min=0):number{
 if(typeof value!=="number"||!Number.isSafeInteger(value)||value<min||value>max)reject("Expected bounded whole-number minor units or quantity");
 return value;
}
function label(value:unknown):string{
 if(typeof value!=="string"||!value.trim()||value.length>100||/[\u0000-\u001f\u007f]/.test(value))reject("Invalid policy reference");
 return value;
}
function currency(value:unknown):string{
 if(typeof value!=="string"||! /^[A-Z]{3}$/.test(value))reject("Invalid currency");
 return value;
}
function safe(n:bigint):number{
 if(n<0n||n>BigInt(Number.MAX_SAFE_INTEGER))reject("Quote exceeds supported amount","MARKETPLACE_AMOUNT_OVERFLOW");
 return Number(n);
}
function minor(value:unknown):bigint{return BigInt(bounded(value));}
export function quoteDelivery(tariff:DeliveryTariff,input:{vehicle:DeliveryVehicle;weightGrams:number;route:DeliveryRoute}){
 const tariffId=label(tariff.id),revision=bounded(tariff.revision,2147483647,1),currencyCode=currency(tariff.currencyCode);
 if(!["MOTORBIKE","CAR","TRUCK"].includes(tariff.vehicle)||input.vehicle!==tariff.vehicle)reject("Vehicle does not match approved tariff","DELIVERY_VEHICLE_UNAVAILABLE");
 const weight=bounded(input.weightGrams,1_000_000_000,1),maxWeight=bounded(tariff.maxWeightGrams,1_000_000_000,1);
 if(weight>maxWeight)reject("Load exceeds vehicle capacity; request a manual quote","DELIVERY_LOAD_EXCEEDED");
 const base=minor(tariff.baseMinor),minimum=minor(tariff.minimumMinor),perKm=minor(tariff.perKmMinor);
 const maxDistance=bounded(tariff.maxRoadDistanceMeters,1_000_000,1);
 let amount:bigint,source:{kind:"ROAD_ROUTE";distanceMeters:number;routeReference:string}|{kind:"FIXED_ZONE";zoneId:string};
 if(input.route?.kind==="ROAD_ROUTE"){
  const distance=bounded(input.route.distanceMeters,1_000_000,1);
  if(distance>maxDistance)reject("Outside approved coverage; request a manual quote","DELIVERY_OUTSIDE_COVERAGE");
  const routeReference=label(input.route.routeReference);
  // Round up the proportional per-kilometre charge once to a minor unit.
  amount=base+(BigInt(distance)*perKm+999n)/1000n;
  source={kind:"ROAD_ROUTE",distanceMeters:distance,routeReference};
 }else if(input.route?.kind==="FIXED_ZONE"){
  const zoneId=label(input.route.zoneId);
  if(!Object.hasOwn(tariff.fixedZones,zoneId))reject("No approved zone price; request a manual quote","DELIVERY_ZONE_UNAVAILABLE");
  amount=minor(tariff.fixedZones[zoneId]);source={kind:"FIXED_ZONE",zoneId};
 }else reject("Verified road distance or approved zone required","DELIVERY_ROUTE_UNVERIFIED");
 return {tariffId,revision,currencyCode,vehicle:tariff.vehicle,source,deliveryMinor:safe(amount<minimum?minimum:amount),confirmed:false as const};
}
export interface MarketplaceAllocationInput {
 currencyCode:string;policyId:string;policyRevision:number;
 merchandiseSubtotalMinor:number;merchantDiscountMinor:number;
 taxMinor:number;deliveryMinor:number;commissionBps:number;
 processorFeeMinor:number;processorFeeBearer:"MERCHANT"|"PLATFORM";
}
/** Illustrative settlement plan: merchant bears its discount; commission
 * applies to net merchandise only, excludes tax/delivery. Processor fee is
 * supplied by a verified provider quote and never silently charged to buyer.
 * Provider capabilities/rounding and actual settlement must be reconciled
 * separately. This function is pure; no money is moved.
 */
export function planMarketplaceAllocation(input:MarketplaceAllocationInput){
 const policyId=label(input.policyId),policyRevision=bounded(input.policyRevision,2147483647,1),currencyCode=currency(input.currencyCode);
 const subtotal=minor(input.merchandiseSubtotalMinor),discount=minor(input.merchantDiscountMinor);
 if(discount>subtotal)reject("Discount exceeds merchandise subtotal");
 const net=subtotal-discount,tax=minor(input.taxMinor),delivery=minor(input.deliveryMinor),fee=minor(input.processorFeeMinor);
 const commissionBps=bounded(input.commissionBps,10000);
 if(input.processorFeeBearer!=="MERCHANT"&&input.processorFeeBearer!=="PLATFORM")reject("Explicit processor fee bearer required");
 // Half-up to one minor unit, once on net merchandise.
 const commission=(net*BigInt(commissionBps)+5000n)/10000n;
 const merchant=net+tax-commission-(input.processorFeeBearer==="MERCHANT"?fee:0n);
 const platform=commission-(input.processorFeeBearer==="PLATFORM"?fee:0n);
 if(merchant<0n||platform<0n)reject("Fee allocation exceeds recipient proceeds; review the policy","MARKETPLACE_ALLOCATION_NEGATIVE");
 const total=net+tax+delivery;
 if(merchant+platform+delivery+fee!==total)reject("Allocation is not balanced");
 return {currencyCode,policyId,policyRevision,commissionBps,merchandiseNetMinor:safe(net),taxMinor:safe(tax),deliveryMinor:safe(delivery),
  customerTotalMinor:safe(total),merchantNetMinor:safe(merchant),riderMinor:safe(delivery),platformCommissionMinor:safe(commission),
  platformNetMinor:safe(platform),processorFeeMinor:safe(fee),processorFeeBearer:input.processorFeeBearer,authorizedToCollect:false as const};
}
