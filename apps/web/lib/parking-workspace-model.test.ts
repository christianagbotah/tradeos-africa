import {test} from "vitest";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {normalizeBay,parseParkingLookup,verifyParkingView,parkingRecoveryKey,decodeParkingCommand,saveParkingCommand,clearParkingCommand,confirmParkingCommand,type ParkingCommand} from "./parking-workspace-model";
const actor={businessId:randomUUID(),branchId:randomUUID(),staffId:randomUUID(),clientId:randomUUID(),role:"OWNER"};
const scope={businessId:actor.businessId,branchId:actor.branchId},bayId=randomUUID(),sessionId=randomUUID(),commandId=randomUUID();
const s={...scope,bayId,sessionId,bayCode:"A-01",ticket:"TRADEOS:PARKING:V1:"+sessionId,entryCommandId:commandId,enteredBy:actor.staffId,enteredAt:"2026-12-07T10:00:00.000Z",state:"OCCUPIED",revision:0,exitCommandId:null,exitedBy:null,exitedAt:null,exitReason:null};
test("verifies capacity, scoped ticket and occupancy counts",()=>{
 const v={...scope,capacity:1,occupied:1,available:0,bays:[{bayId,bayCode:"A-01",session:s}],recentExited:[],hasOlderExited:false};
 assert.equal(verifyParkingView(v,scope).occupied,1);
 assert.equal(parseParkingLookup(s.ticket),sessionId);assert.equal(normalizeBay(" a-01 "),"A-01");
 assert.throws(()=>parseParkingLookup("https://example.test"));assert.throws(()=>verifyParkingView({...v,occupied:0},scope));
 assert.throws(()=>verifyParkingView({...v,bays:[{bayId,bayCode:"A-01",session:{...s,branchId:randomUUID()}}]},scope));
});
test("exact entry and exit confirmation, no replacement pending request",()=>{
 const key=parkingRecoveryKey("account",actor),map=new Map<string,string>(),store={getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>{map.set(k,v);},removeItem:(k:string)=>{map.delete(k);}};
 const entry:ParkingCommand={kind:"ENTRY",bayId,sessionId,commandId};
 saveParkingCommand(store,key,entry);assert.deepEqual(decodeParkingCommand(store.getItem(key),key),entry);
 assert.throws(()=>saveParkingCommand(store,key,{...entry,commandId:randomUUID()}));
 assert.equal(confirmParkingCommand({session:s,replayed:false},entry,actor).session?.state,"OCCUPIED");
 clearParkingCommand(store,key,entry);
 const exit:ParkingCommand={kind:"EXIT",sessionId,commandId:randomUUID(),expectedRevision:0,reason:"Vehicle left"};
 const exited={...s,state:"EXITED",revision:1,exitCommandId:exit.commandId,exitedBy:actor.staffId,exitedAt:"2026-12-07T11:00:00.000Z",exitReason:exit.reason};
 assert.equal(confirmParkingCommand({session:exited,replayed:true},exit,actor).session?.state,"EXITED");
 assert.throws(()=>confirmParkingCommand({session:{...exited,exitedBy:randomUUID()},replayed:false},exit,actor));
});
