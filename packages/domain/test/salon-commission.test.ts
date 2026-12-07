import {test} from "vitest";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {estimateSalonCommission as estimate,reviewSalonCommissions as review,type SalonCommissionLine} from "../src/salon-commission.js";
const scope={businessId:randomUUID(),branchId:randomUUID()};
const base:SalonCommissionLine={...scope,bookingId:randomUUID(),staffId:randomUUID(),saleLineId:randomUUID(),currencyCode:"GHS",
 grossServiceNetMinor:10001,acceptedReturnNetMinor:0,rateBps:2500,bookingState:"COMPLETED",itemKind:"SERVICE",saleState:"COMPLETED"};
test("rounds exact minor units and removes accepted return revenue",()=>{
 assert.equal(estimate(base).estimatedCommissionMinor,2500);
 assert.equal(estimate({...base,acceptedReturnNetMinor:2001,saleState:"PARTIALLY_REFUNDED"}).estimatedCommissionMinor,2000);
 assert.equal(estimate({...base,acceptedReturnNetMinor:10001,saleState:"REFUNDED"}).estimatedCommissionMinor,0);
 assert.equal(estimate({...base,grossServiceNetMinor:2}).estimatedCommissionMinor,1);
 assert.equal(estimate({...base,grossServiceNetMinor:Number.MAX_SAFE_INTEGER,rateBps:10000}).estimatedCommissionMinor,Number.MAX_SAFE_INTEGER);
 assert.equal(estimate(base).payable,false);
});
test("refuses bad rates, amounts, non-service and unposted evidence",()=>{
 for(const change of [{currencyCode:"ghs"},{grossServiceNetMinor:NaN},{grossServiceNetMinor:1.25},{acceptedReturnNetMinor:-1},{acceptedReturnNetMinor:10002},{rateBps:10001},{rateBps:-1},{rateBps:0.25},{bookingState:"BOOKED"},{saleState:"OPEN"},{itemKind:"PRODUCT"}])
 assert.throws(()=>estimate({...base,...change} as SalonCommissionLine));
});
test("recomputes cumulative rounded commission after each partial return",()=>{
 const estimates=Array.from({length:11},(_,acceptedReturnNetMinor)=>estimate({...base,grossServiceNetMinor:10,acceptedReturnNetMinor,rateBps:3333}).estimatedCommissionMinor);
 assert.equal(estimates.slice(1).reduce((sum,v,i)=>sum+estimates[i]!-v,0),estimates[0]);
 assert.equal(estimates.at(-1),0);
});
test("separates currencies and workers and rejects duplicate or foreign service lines",()=>{
 const b={...base,saleLineId:randomUUID()},c={...base,saleLineId:randomUUID(),currencyCode:"USD"};
 const r=review(scope,[base,b,c]);assert.equal(r.totals.length,2);
 assert.equal(r.totals.find(t=>t.currencyCode==="GHS")?.estimatedCommissionMinor,5000);
 assert.equal(r.totals.find(t=>t.currencyCode==="USD")?.lineCount,1);assert.equal(r.payable,false);
 assert.throws(()=>review(scope,[base,{...base,saleLineId:base.saleLineId.toUpperCase()}]));
 assert.throws(()=>review(scope,[{...base,branchId:randomUUID()}]));
 const large={...base,grossServiceNetMinor:Number.MAX_SAFE_INTEGER};
 assert.throws(()=>review(scope,[large,{...large,saleLineId:randomUUID()}]));
});
