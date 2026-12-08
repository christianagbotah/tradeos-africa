import {test} from "vitest";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {variance,verifyHandovers,handoverKey,decodeHandover,saveHandover,clearHandover,confirmHandover,type Command} from "./container-handover-model";
const actor={businessId:randomUUID(),branchId:randomUUID(),staffId:randomUUID(),clientId:randomUUID(),role:"OWNER"},scope={businessId:actor.businessId,branchId:actor.branchId};
const command:Command={poolId:randomUUID(),staffShiftId:randomUUID(),commandId:randomUUID(),expectedUsable:20,expectedDamaged:4,customerOutstanding:0,countedUsable:19,countedDamaged:5,note:"Physical handover",physicalConfirmed:true};
const h={...scope,...command,handoverId:randomUUID(),operatingDayId:randomUUID(),actorStaffId:actor.staffId,occurredAt:"2026-12-08T10:00:00.000Z",...variance(command)};
test("distinguishes damaged and usable variance even when total matches",()=>{
 const v={...scope,activeShift:{shiftId:command.staffShiftId,operatingDayId:h.operatingDayId,openedAt:"2026-12-08T09:00:00.000Z"},handovers:[h],hasMore:false};
 assert.equal(verifyHandovers(v,scope).handovers[0]?.matched,false);
 assert.equal(h.totalVariance,0);assert.throws(()=>verifyHandovers({...v,handovers:[{...h,matched:true}]},scope));assert.throws(()=>verifyHandovers({...v,handovers:[h,h]},scope));
});
test("preserves exact handover identity on response loss",()=>{
 const key=handoverKey("account",actor),map=new Map<string,string>(),storage={getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>{map.set(k,v);},removeItem:(k:string)=>{map.delete(k);}};
 saveHandover(storage,key,command);assert.deepEqual(decodeHandover(storage.getItem(key),key),command);assert.throws(()=>saveHandover(storage,key,{...command,countedUsable:20}));
 assert.equal(confirmHandover({handover:h,replayed:true},command,actor).handover.usableVariance,-1);assert.throws(()=>confirmHandover({handover:{...h,commandId:randomUUID()},replayed:false},command,actor));clearHandover(storage,key,command);
});
