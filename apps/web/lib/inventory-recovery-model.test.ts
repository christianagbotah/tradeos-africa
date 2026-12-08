import {test} from "vitest";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {parseRecoveryWeight,recoveryKey,decodeRecovery,saveRecovery,clearRecovery,verifyRecoveryList,confirmRecovery,type RecoveryRequest} from "./inventory-recovery-model";
const actor={businessId:randomUUID(),branchId:randomUUID(),staffId:randomUUID(),clientId:randomUUID(),role:"OWNER"},currency="GHS";
const request:RecoveryRequest={itemId:randomUUID(),commandId:randomUUID(),sourceLocation:"QUARANTINE",inputKg:50,recoveredKg:45,packingExpenseId:null,note:"Measured and inspected",approved:true};
const {approved:_,...evidence}=request;
const recovery={...evidence,businessId:actor.businessId,branchId:actor.branchId,recoveryId:randomUUID(),actorStaffId:actor.staffId,wasteKg:5,inputValueMinor:10000,recoveredValueMinor:9000,lossMinor:1000,packingExpenseMinor:0,currencyCode:currency,occurredAt:"2026-12-07T10:00:00.000Z"};
test("parses exact weights and verifies scoped mass/value reconciliation",()=>{
 assert.equal(parseRecoveryWeight("45.125"),45.125);for(const x of ["","-1","1e2","0.000000001","Infinity"])assert.equal(parseRecoveryWeight(x),null);
 const list={businessId:actor.businessId,branchId:actor.branchId,items:[{itemId:request.itemId,name:"Cement",quarantineKg:50,damagedKg:0}],recoveries:[recovery],packingExpenses:[],hasMore:false,hasOlderExpenses:false};
 assert.equal(verifyRecoveryList(list,actor,currency).recoveries[0]?.lossMinor,1000);
 for(const patch of [{lossMinor:999},{wasteKg:4},{branchId:randomUUID()},{packingExpenseMinor:10}])assert.throws(()=>verifyRecoveryList({...list,recoveries:[{...recovery,...patch}]},actor,currency));
});
test("recovers exact request without duplicating stock or accepting changed confirmation",()=>{
 const key=recoveryKey("account",actor),map=new Map<string,string>(),storage={getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>{map.set(k,v);},removeItem:(k:string)=>{map.delete(k);}};
 saveRecovery(storage,key,request);assert.deepEqual(decodeRecovery(storage.getItem(key),key),request);
 assert.throws(()=>saveRecovery(storage,key,{...request,commandId:randomUUID()}));
 assert.equal(confirmRecovery({recovery,replayed:true},request,actor,currency).recovery.recoveryId,recovery.recoveryId);
 assert.throws(()=>confirmRecovery({recovery:{...recovery,commandId:randomUUID()},replayed:true},request,actor,currency));
 clearRecovery(storage,key,request);assert.equal(storage.getItem(key),null);
});
