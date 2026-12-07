import {test} from "vitest";
import assert from "node:assert/strict";
import {quoteReservationPickup as quote,type PickupQuoteInput} from "../src/reservation-pickup.js";
const base:PickupQuoteInput={terms:{agreementId:"agreement-1",currencyCode:"GHS",policy:"SHARED_INCREASE",agreedUnitNetMinor:10000,quantityCommitted:10,validUntil:"2027-01-01T00:00:00.000Z",customerIncreaseBps:5000,consentReference:"signed-terms-1"},quantityAlreadyPicked:0,quantity:3,currentUnitNetMinor:12000,quotedAt:"2026-12-07T12:00:00.000Z"};
test("fixed, floating and shared price increases conserve original and market values",()=>{
 const shared=quote(base);assert.equal(shared.customerNetMinor,33000);assert.equal(shared.customerAdjustmentMinor,3000);assert.equal(shared.merchantMarketDifferenceMinor,3000);
 assert.equal(shared.customerNetMinor+shared.merchantMarketDifferenceMinor,shared.marketNetMinor);
 assert.equal(quote({...base,terms:{...base.terms,policy:"FIXED",customerIncreaseBps:0}}).customerNetMinor,30000);
 assert.equal(quote({...base,terms:{...base.terms,policy:"FLOATING",customerIncreaseBps:10000}}).customerNetMinor,36000);
 assert.equal(quote({...base,currentUnitNetMinor:9000}).customerNetMinor,27000);
});
test("three partial pickups preserve same-price totals and exact remaining quantity",()=>{
 const p1=quote({...base,currentUnitNetMinor:10001}),p2=quote({...base,quantityAlreadyPicked:3,quantity:4,currentUnitNetMinor:10001}),p3=quote({...base,quantityAlreadyPicked:7,quantity:3,currentUnitNetMinor:10001});
 assert.equal(p3.remainingQuantity,0);
 assert.equal(p1.customerNetMinor+p2.customerNetMinor+p3.customerNetMinor,quote({...base,quantity:10,currentUnitNetMinor:10001}).customerNetMinor);
});
test("rejects expiry, excess pickup, missing consent and unsafe values",()=>{
 for(const patch of [{quantity:11},{quantityAlreadyPicked:8},{quantity:0},{quantity:1.5},{currentUnitNetMinor:NaN},{currentUnitNetMinor:Number.MAX_SAFE_INTEGER},{quotedAt:base.terms.validUntil}])assert.throws(()=>quote({...base,...patch}));
 assert.throws(()=>quote({...base,terms:{...base.terms,consentReference:""}}));
 assert.throws(()=>quote({...base,terms:{...base.terms,customerIncreaseBps:10001}}));
});
