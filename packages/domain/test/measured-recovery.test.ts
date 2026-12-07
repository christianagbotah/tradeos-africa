import {test} from "vitest";
import assert from "node:assert/strict";
import {planMeasuredRecovery} from "../src/measured-recovery.js";
test("conserves weight and cost for measured cement recovery",()=>{
 assert.deepEqual(planMeasuredRecovery({sourceKg:100,sourceValueMinor:20000,inputKg:50,recoveredKg:45}),{inputKg:50,recoveredKg:45,wasteKg:5,inputValueMinor:10000,recoveredValueMinor:9000,lossMinor:1000});
});
test("handles fractional weights, complete waste and integer rounding",()=>{
 const p=planMeasuredRecovery({sourceKg:3,sourceValueMinor:100,inputKg:1,recoveredKg:0.33333333});
 assert.equal(p.wasteKg,0.66666667);assert.equal(p.inputValueMinor,p.recoveredValueMinor+p.lossMinor);
 assert.equal(planMeasuredRecovery({sourceKg:50,sourceValueMinor:10000,inputKg:50,recoveredKg:0}).lossMinor,10000);
});
test("rejects impossible mass, precision and unsafe values",()=>{
 for(const changes of [{inputKg:51},{recoveredKg:51},{inputKg:0},{recoveredKg:-1},{recoveredKg:0.000000001},{sourceValueMinor:1.5}])assert.throws(()=>planMeasuredRecovery({sourceKg:50,sourceValueMinor:10000,inputKg:50,recoveredKg:45,...changes}));
});
