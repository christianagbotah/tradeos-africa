import {test} from "vitest";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {parseCount,verifyContainers,containerKey,decodeContainer,saveContainer,clearContainer,confirmContainer,type Command} from "./container-workspace-model";
const actor={businessId:randomUUID(),branchId:randomUUID(),staffId:randomUUID(),clientId:randomUUID(),role:"OWNER"},scope={businessId:actor.businessId,branchId:actor.branchId},poolId=randomUUID(),customerId=randomUUID();
const p={...scope,poolId,code:"CRATE-01",label:"Crates",initialUsable:24,total:24,usable:14,outstanding:10,damaged:0};
const c:Command={kind:"MOVE",poolId,customerId,commandId:randomUUID(),movement:"ISSUE",quantity:10,note:"Physical issue",physicalConfirmed:true};
const event={...scope,poolId,customerId,commandId:c.commandId,eventId:randomUUID(),actorStaffId:actor.staffId,kind:"ISSUE",quantity:10,note:c.note,occurredAt:"2026-12-07T12:00:00.000Z",operatingDayId:null,staffShiftId:null};
test("reconciles pool and customer custody and rejects invalid evidence",()=>{
 const v={...scope,pools:[p],customerBalances:[{poolId,customerId,outstanding:10}],events:[event],hasMore:false};
 assert.equal(verifyContainers(v,scope).pools[0]?.outstanding,10);assert.equal(parseCount("10"),10);assert.equal(parseCount("1.5"),null);
 assert.throws(()=>verifyContainers({...v,customerBalances:[]},scope));assert.throws(()=>verifyContainers({...v,pools:[{...p,usable:15}]},scope));assert.throws(()=>verifyContainers({...v,events:[event,event]},scope));
});
test("verifies exact physical movement replay and scoped identity",()=>{
 const key=containerKey("account",actor),map=new Map<string,string>(),storage={getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>{map.set(k,v);},removeItem:(k:string)=>{map.delete(k);}};
 saveContainer(storage,key,c);assert.deepEqual(decodeContainer(storage.getItem(key),key),c);assert.throws(()=>saveContainer(storage,key,{...c,quantity:11}));
 assert.equal(confirmContainer({pool:p,event,replayed:true},c,actor).pool.usable,14);assert.throws(()=>confirmContainer({pool:p,event:{...event,quantity:11},replayed:false},c,actor));clearContainer(storage,key,c);
});
