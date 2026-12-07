import {test} from "vitest";
import assert from "node:assert/strict";
import {commissionSettlementReview} from "../src/salon-commission-settlement.js";
test("uncollected or changed earning cannot be paid",()=>{
 const base={retainedNetMinor:10000,rateBps:2500,approvedMinor:2500,paidMinor:0,collected:true};
 assert.equal(commissionSettlementReview(base).payable,true);
 assert.equal(commissionSettlementReview({...base,collected:false}).payable,false);
 assert.equal(commissionSettlementReview({...base,retainedNetMinor:8000}).approvalStale,true);
});
test("later accepted return exposes overpayment, not a second payout",()=>{
 const r=commissionSettlementReview({retainedNetMinor:8000,rateBps:2500,approvedMinor:2500,paidMinor:2500,collected:true});
 assert.equal(r.overpaidMinor,500);assert.equal(r.payable,false);
 assert.throws(()=>commissionSettlementReview({retainedNetMinor:8000,rateBps:2500,approvedMinor:2000,paidMinor:2500,collected:true}));
});
