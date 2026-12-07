import {test} from "vitest";
import assert from "node:assert/strict";
import {planPartialPickup} from "../src/customer-stock-reservations.js";
test("partial pickup uses exact quantity and canonical rounded price",()=>{assert.deepEqual(planPartialPickup(10,4,500),{remaining:6,amountMinor:2000});assert.deepEqual(planPartialPickup(1.5,0.33333333,301),{remaining:1.16666667,amountMinor:100});});
test("rejects over-pickup, invalid weight, zero and unsafe money",()=>{for(const [r,q,p] of [[10,11,500],[10,0,500],[10,.000000001,500],[10,1,0],[10,10,Number.MAX_SAFE_INTEGER],[10,.00000001,1]])assert.throws(()=>planPartialPickup(r!,q!,p!));});
