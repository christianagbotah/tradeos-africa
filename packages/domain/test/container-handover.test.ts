import {test} from "vitest";
import assert from "node:assert/strict";
import {reviewContainerHandover} from "../src/container-handover.js";
test("records shortages, excesses and misclassified damage independently",()=>{
 const base={expectedUsable:20,expectedDamaged:4,customerOutstanding:10,countedUsable:19,countedDamaged:5};
 assert.deepEqual(reviewContainerHandover(base),{usableVariance:-1,damagedVariance:1,totalVariance:0,matched:false});
 assert.equal(reviewContainerHandover({...base,countedUsable:20,countedDamaged:4}).matched,true);
 assert.equal(reviewContainerHandover({...base,countedUsable:18,countedDamaged:4}).totalVariance,-2);
});
test("rejects fractional, negative and impossible counts",()=>{const base={expectedUsable:20,expectedDamaged:4,customerOutstanding:10,countedUsable:20,countedDamaged:4};for(const patch of [{countedUsable:-1},{expectedDamaged:0.5},{customerOutstanding:1000000},{countedDamaged:1000000}])assert.throws(()=>reviewContainerHandover({...base,...patch}));});
