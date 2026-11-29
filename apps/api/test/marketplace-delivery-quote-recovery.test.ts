import {describe,expect,it} from "vitest";
import {decodeDeliveryOrderRecovery,deliveryOrderRecoveryKey,deliveryOrderMatchesInput,deliveryOrderMatchesRecovery,type DeliveryOrderRequestInput,decodeDeliveryQuoteRecovery,deliveryQuoteRecoveryKey,deliveryQuoteMatchesRecovery,deliveryQuoteMatchesInput,deliveryEstimateMinor,type DeliveryQuote,type DeliveryQuoteInput} from "@tradeos/contracts";
const id="11111111-1111-4111-8111-111111111111",store="22222222-2222-4222-8222-222222222222",unit="33333333-3333-4333-8333-333333333333";
const input:DeliveryQuoteInput={storefrontId:store,clientRequestId:id,currencyCode:"GHS",destinationLocality:"Madina",shareLocalityConsent:true,lines:[{unitId:unit,quantity:2,expectedPriceMinor:1000}]};
const record={version:1 as const,clientRequestId:id,storefrontId:store,createdAt:1700000000000};
const quote:DeliveryQuote={id,storefrontId:store,storefrontName:"Demo",destinationLocality:"Madina",currencyCode:"GHS",listedSubtotalMinor:2000,deliveryMinor:null,estimatedSubtotalWithDeliveryMinor:null,revision:1,state:"REQUESTED",createdAt:"2026-11-28T00:00:00Z",expiresAt:"2026-11-29T00:00:00Z",updatedAt:"2026-11-28T00:00:00Z",lines:[{unitId:unit,name:"Rice",unitLabel:"bag",quantity:2,unitPriceMinor:1000,lineTotalMinor:2000}],fulfillment:"DELIVERY_QUOTE",binding:false,stockReserved:false,paymentEnabled:false,dispatchEnabled:false};
describe("delivery quote recovery",()=>{
 it("stores only public identifiers and timestamp, scoped by account",()=>{
  expect(decodeDeliveryQuoteRecovery(JSON.stringify({...record,destinationLocality:"secret",accessToken:"secret",input}))).toEqual(record);
  expect(deliveryQuoteRecoveryKey(id)).not.toBe(deliveryQuoteRecoveryKey(store));
  expect(()=>decodeDeliveryQuoteRecovery(JSON.stringify({...record,clientRequestId:"bad"}))).toThrow();
  expect(()=>decodeDeliveryQuoteRecovery("{")).toThrow();
 });
 it("validates exact acknowledgement and rejects mismatched or unsafe recovery",()=>{
  expect(deliveryQuoteMatchesInput(quote,input)).toBe(true);
  expect(deliveryQuoteMatchesRecovery({clientRequestId:id,quote},record)).toBe(true);
  for(const invalid of [{...quote,paymentEnabled:true},{...quote,stockReserved:true},{...quote,listedSubtotalMinor:1},{...quote,lines:[]},{...quote,storefrontId:unit}]){
   expect(deliveryQuoteMatchesInput(invalid,input)).toBe(false);
   expect(deliveryQuoteMatchesRecovery({clientRequestId:id,quote:invalid},record)).toBe(false);
  }
  expect(deliveryQuoteMatchesRecovery({clientRequestId:store,quote},record)).toBe(false);
  expect(deliveryQuoteMatchesRecovery({clientRequestId:id,quote:null},record)).toBe(false);
 });
 it("supports zero delivery charge, rejects fractional minor units and overflow",()=>{
  expect(deliveryEstimateMinor("0")).toBe(0);expect(deliveryEstimateMinor("12.50")).toBe(1250);
  for(const value of ["","-1","1.234","1e2","NaN","99999999999999.99"])expect(deliveryEstimateMinor(value)).toBeNull();
 });
});

describe("delivery order recovery and acknowledgement",()=>{
 it("stores lookup-only identifiers and verifies the accepted estimate",()=>{
  const orderRecord={version:1 as const,clientRequestId:id,quoteId:store,createdAt:record.createdAt};
  const request:DeliveryOrderRequestInput={quoteId:store,expectedQuoteRevision:2,clientRequestId:id,currencyCode:"GHS",expectedEstimateMinor:2500,confirmEstimateAndTemporaryHold:true};
  const order={...quote,quoteId:store,quoteRevision:2,fulfillment:"DELIVERY_ORDER_REQUEST",state:"REQUESTED",stockReserved:true,deliveryMinor:500,acceptedEstimateMinor:2500,finalTotalConfirmed:false,merchantConfirmed:false};
  expect(decodeDeliveryOrderRecovery(JSON.stringify({...orderRecord,destinationLocality:"secret",accessToken:"secret"}))).toEqual(orderRecord);
  expect(deliveryOrderRecoveryKey(id)).not.toBe(deliveryQuoteRecoveryKey(id));
  expect(deliveryOrderMatchesInput(order,request)).toBe(true);
  expect(deliveryOrderMatchesRecovery({clientRequestId:id,order},orderRecord)).toBe(true);
  for(const invalid of [{...order,merchantConfirmed:true},{...order,paymentEnabled:true},{...order,acceptedEstimateMinor:2499},{...order,state:"CANCELLED"},{...order,quoteId:unit}]){
   expect(deliveryOrderMatchesInput(invalid,request)).toBe(false);
   expect(deliveryOrderMatchesRecovery({clientRequestId:id,order:invalid},orderRecord)).toBe(false);
  }
  expect(deliveryOrderMatchesRecovery({clientRequestId:unit,order},orderRecord)).toBe(false);
  expect(()=>decodeDeliveryOrderRecovery(JSON.stringify({...orderRecord,quoteId:"bad"}))).toThrow();
 });
});
