import {test} from "vitest";
import assert from "node:assert/strict";
import {applyContainerCount} from "../src/returnable-containers.js";
test("issues and returns usable/damaged packaging without changing physical total",()=>{
 const initial={total:24,usable:24,outstanding:0,damaged:0};
 const issue=applyContainerCount(initial,"ISSUE",10,0);
 assert.deepEqual(issue,{balance:{total:24,usable:14,outstanding:10,damaged:0},customerOutstanding:10});
 const good=applyContainerCount(issue.balance,"RETURN_USABLE",6,issue.customerOutstanding);
 const damaged=applyContainerCount(good.balance,"RETURN_DAMAGED",4,good.customerOutstanding);
 assert.deepEqual(damaged,{balance:{total:24,usable:20,outstanding:0,damaged:4},customerOutstanding:0});
 assert.deepEqual(applyContainerCount(damaged.balance,"RETIRE_DAMAGED",4,0).balance,{total:20,usable:20,outstanding:0,damaged:0});
});
test("rejects duplicate return, over-issue, fractional and inflated counts",()=>{
 const b={total:24,usable:14,outstanding:10,damaged:0};
 for(const [kind,n,held] of [["RETURN_USABLE",6,5],["ISSUE",15,0],["RETIRE_DAMAGED",1,0],["ADD_USABLE",1000000,0],["ISSUE",1.5,0]] as const)assert.throws(()=>applyContainerCount(b,kind,n,held));
});
