import {describe,expect,it} from "vitest";
import {quoteDelivery,planMarketplaceAllocation,type DeliveryTariff,type DeliveryRoute,type MarketplaceAllocationInput} from "./marketplace-quote.js";
const tariff:DeliveryTariff={id:"synthetic-adenta",revision:2,currencyCode:"GHS",vehicle:"MOTORBIKE",maxWeightGrams:15000,
 minimumMinor:500,baseMinor:300,perKmMinor:200,maxRoadDistanceMeters:15000,fixedZones:{SYNTHETIC_NEAR:650}};
const route=(distanceMeters:number):DeliveryRoute=>({kind:"ROAD_ROUTE",distanceMeters,routeReference:"verified-fixture-route"});
const input=(distanceMeters:number)=>({vehicle:"MOTORBIKE" as const,weightGrams:1000,route:route(distanceMeters)});
describe("local delivery quote arithmetic (no live tariffs or collection)",()=>{
 it("uses reviewed versions, minimum, exact minor units and road-distance rounding",()=>{
  expect(quoteDelivery(tariff,input(100))).toMatchObject({deliveryMinor:500,revision:2,confirmed:false});
  expect(quoteDelivery(tariff,input(3000)).deliveryMinor).toBe(900);
  expect(quoteDelivery(tariff,input(3001)).deliveryMinor).toBe(901);
  expect(quoteDelivery(tariff,{...input(100),route:{kind:"FIXED_ZONE",zoneId:"SYNTHETIC_NEAR"}}).deliveryMinor).toBe(650);
 });
 it("rejects unverified proximity, coverage, payload and unsafe rate errors",()=>{
  for(const bad of [NaN,Infinity,-1,0,1.25,15001])expect(()=>quoteDelivery(tariff,input(bad))).toThrow();
  expect(()=>quoteDelivery(tariff,{...input(100),weightGrams:16000})).toThrow(/capacity/);
  expect(()=>quoteDelivery(tariff,{...input(100),vehicle:"TRUCK"})).toThrow(/Vehicle/);
  expect(()=>quoteDelivery(tariff,{...input(100),route:{kind:"FIXED_ZONE",zoneId:"toString"}})).toThrow(/zone/);
  expect(()=>quoteDelivery(tariff,{...input(100),route:{kind:"STRAIGHT_LINE",distanceMeters:100} as unknown as DeliveryRoute})).toThrow(/Verified road/);
  expect(()=>quoteDelivery({...tariff,perKmMinor:Number.MAX_SAFE_INTEGER},input(15000))).toThrow(/exceeds/);
 });
});
const allocation:MarketplaceAllocationInput={currencyCode:"GHS",policyId:"synthetic-commission",policyRevision:1,
 merchandiseSubtotalMinor:10000,merchantDiscountMinor:0,taxMinor:0,deliveryMinor:1000,commissionBps:500,processorFeeMinor:100,processorFeeBearer:"MERCHANT"};
describe("marketplace allocation (not provider settlement)",()=>{
 it("reconciles merchant, platform, rider and fee without a wallet or double charge",()=>{
  expect(planMarketplaceAllocation(allocation)).toMatchObject({customerTotalMinor:11000,merchantNetMinor:9400,riderMinor:1000,platformCommissionMinor:500,platformNetMinor:500,processorFeeMinor:100,authorizedToCollect:false});
  expect(planMarketplaceAllocation({...allocation,processorFeeBearer:"PLATFORM"})).toMatchObject({merchantNetMinor:9500,platformNetMinor:400,customerTotalMinor:11000});
 });
 it("excludes tax and delivery from commission and applies merchant discounts once",()=>{
  expect(planMarketplaceAllocation({...allocation,merchantDiscountMinor:2000,taxMinor:900})).toMatchObject({merchandiseNetMinor:8000,platformCommissionMinor:400,customerTotalMinor:9900,merchantNetMinor:8400});
  expect(planMarketplaceAllocation({...allocation,merchandiseSubtotalMinor:101,commissionBps:500,processorFeeMinor:0}).platformCommissionMinor).toBe(5);
  expect(planMarketplaceAllocation({...allocation,merchandiseSubtotalMinor:110,commissionBps:500,processorFeeMinor:0}).platformCommissionMinor).toBe(6);
 });
 it("holds invalid or negative allocations and exact-safe overflow",()=>{
  for(const patch of [{commissionBps:-1},{commissionBps:10001},{merchantDiscountMinor:10001},{processorFeeMinor:501,processorFeeBearer:"PLATFORM"},{merchandiseSubtotalMinor:NaN},{deliveryMinor:0.1},{merchandiseSubtotalMinor:Number.MAX_SAFE_INTEGER}]){
   expect(()=>planMarketplaceAllocation({...allocation,...patch} as MarketplaceAllocationInput)).toThrow();
  }
 });
 it("balances thousands of deterministic small amount, fee and rate combinations",()=>{
  for(let net=0;net<=500;net+=7)for(let bps=0;bps<=10000;bps+=317){
   const plan=planMarketplaceAllocation({...allocation,merchandiseSubtotalMinor:net,commissionBps:bps,processorFeeMinor:0,taxMinor:3,deliveryMinor:25});
   expect(plan.merchantNetMinor+plan.riderMinor+plan.platformNetMinor+plan.processorFeeMinor).toBe(plan.customerTotalMinor);
  }
 });
});
