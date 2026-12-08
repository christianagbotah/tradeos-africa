import {test} from "vitest";
import assert from "node:assert/strict";
import {reviewTipCustody} from "../src/salon-tip-custody.js";
test("tips remain staff liability until actual handover",()=>{assert.deepEqual(reviewTipCustody(1500,500),{receivedMinor:1500,paidMinor:500,liabilityMinor:1000,salesRevenueMinor:0,expenseMinor:0});assert.equal(reviewTipCustody(1500,1500).liabilityMinor,0);});
test("rejects impossible or unsafe custody totals",()=>{for(const [a,b] of [[500,501],[1.5,0],[-1,0],[100,-1],[Number.MAX_SAFE_INTEGER+1,0]])assert.throws(()=>reviewTipCustody(a!,b!));});
