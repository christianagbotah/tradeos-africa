import {test} from "vitest";
import assert from "node:assert/strict";
import {preparationDraft,NEXT_PREPARATION_ACTION,confirmPreparationResponse,matchesKitchenActor,kitchenRecoveryKey,decodeKitchenRecovery,persistKitchenRecovery,clearKitchenRecovery,kitchenPickupAnnouncement,type KitchenPendingRequest} from "./kitchen-workspace-model";
const row={id:"line-1",name:" Waakye ",quantity:"2",station:"KITCHEN" as const,modifiers:"No pepper, Extra gari",allergyNote:"Peanut allergy"};
test("preserves explicit station, whole portions and preparation notes",()=>{
  assert.deepEqual(preparationDraft(" R-1 "," 001 ",[row]),{orderReference:"R-1",pickupNumber:"001",lines:[{id:"line-1",name:"Waakye",quantity:2,station:"KITCHEN",modifiers:["No pepper","Extra gari"],allergyNote:"Peanut allergy"}]});
});
test("rejects incomplete or unsupported preparation drafts",()=>{
  for(const bad of [{...row,name:""},{...row,quantity:"0"},{...row,quantity:"1.5"},{...row,quantity:"1e2"},{...row,quantity:"1001"}])assert.throws(()=>preparationDraft("R-1","001",[bad]));
  assert.throws(()=>preparationDraft("R-1","001",[row,row]));
  assert.throws(()=>preparationDraft("","001",[row]));
});
test("offers only the next preparation action and never a payment action",()=>{
  assert.deepEqual(NEXT_PREPARATION_ACTION,{NEW:"ACCEPT",ACCEPTED:"START",PREPARING:"READY",READY:"SERVE"});
  assert.equal(NEXT_PREPARATION_ACTION.SERVED,undefined);
});

const actor={businessId:"b",branchId:"br",staffId:"s",clientId:"d",role:"OWNER"};
const draft=preparationDraft("R-1","001",[row]);
const original={...draft,...actor,id:"t1",revision:0,state:"NEW",events:[],stations:{KITCHEN:"NEW"}};
const createRequest:KitchenPendingRequest={path:"/tickets",method:"POST",body:draft};
const changeRequest:KitchenPendingRequest={path:"/tickets/t1",method:"PATCH",ticketId:"t1",
  body:{commandId:"cmd1",expectedRevision:0,action:"ACCEPT",station:"KITCHEN"}};
const event={commandId:"cmd1",revision:1,actorStaffId:"s",action:"ACCEPT",station:"KITCHEN",reason:null,ticketState:"ACCEPTED"};
const accepted={...original,revision:1,state:"ACCEPTED",events:[event]};
test("creation confirmation rejects a different same-branch order or altered preparation lines",()=>{
  assert.deepEqual(confirmPreparationResponse(createRequest,{ticket:original,replayed:false},actor),{replayed:false,pickupBecameReady:false});
  assert.doesNotThrow(()=>confirmPreparationResponse(createRequest,{ticket:accepted,replayed:true},actor));
  for(const ticket of [{...original,orderReference:"other"},{...original,pickupNumber:"002"},
    {...original,lines:[{...draft.lines[0],allergyNote:null}]},{...original,branchId:"other"}])
    assert.throws(()=>confirmPreparationResponse(createRequest,{ticket,replayed:false},actor));
  assert.throws(()=>confirmPreparationResponse(createRequest,{ticket:accepted,replayed:false},actor));
});
test("transition confirmation requires exact ticket, command, actor and revision, including replay",()=>{
  const result={ticket:accepted,event,replayed:false,pickupBecameReady:false};
  assert.deepEqual(confirmPreparationResponse(changeRequest,result,actor),{replayed:false,pickupBecameReady:false});
  assert.doesNotThrow(()=>confirmPreparationResponse(changeRequest,{...result,replayed:true,ticket:{...accepted,revision:2,state:"PREPARING"}},actor));
  for(const bad of [{...result,ticket:{...accepted,id:"other"}},{...result,event:{...event,commandId:"other"}},
    {...result,event:{...event,actorStaffId:"other"}},{...result,event:{...event,revision:2}},
    {...result,ticket:{...accepted,events:[]}},{...result,pickupBecameReady:true}])
    assert.throws(()=>confirmPreparationResponse(changeRequest,bad,actor));
});
test("preparation requests cannot move between staff, devices, role or branches",()=>{
  assert.equal(matchesKitchenActor(actor,{...actor}),true);
  for(const field of ["businessId","branchId","staffId","clientId","role"] as const)
    assert.equal(matchesKitchenActor(actor,{...actor,[field]:"other"}),false);
  assert.equal(matchesKitchenActor(actor,null),false);
});

const storageForTest=()=>{
 const data=new Map<string,string>();
 return {getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>{data.set(k,v);},removeItem:(k:string)=>{data.delete(k);}};
};
const recoveryKey=kitchenRecoveryKey("account",actor);
const scope="?businessId=b&branchId=br";
const savedCreate:KitchenPendingRequest={...createRequest,path:"/v1/kitchen/tickets"+scope};
const ticketId="11111111-1111-4111-8111-111111111111";
const savedChange:KitchenPendingRequest={method:"PATCH",ticketId,path:"/v1/kitchen/tickets/"+ticketId+scope,body:{commandId:"22222222-2222-4222-8222-222222222222",expectedRevision:3,action:"READY",station:"KITCHEN"}};
test("tab recovery keeps exact pending requests and clears only matching evidence",()=>{
 for(const request of [savedCreate,savedChange]){
  const store=storageForTest();
  persistKitchenRecovery(store,recoveryKey,actor,request);
  assert.deepEqual(decodeKitchenRecovery(store.getItem(recoveryKey),recoveryKey,actor),request);
  persistKitchenRecovery(store,recoveryKey,actor,request);
  const other=request.method==="POST"?savedChange:savedCreate;
  assert.throws(()=>persistKitchenRecovery(store,recoveryKey,actor,other));
  assert.throws(()=>clearKitchenRecovery(store,recoveryKey,other));
  clearKitchenRecovery(store,recoveryKey,request);
  assert.equal(decodeKitchenRecovery(store.getItem(recoveryKey),recoveryKey,actor),null);
 }
});
test("recovery rejects wrong account, branch, endpoint, malformed command and invalid JSON",()=>{
 const raw=JSON.stringify({key:recoveryKey,request:savedChange});
 assert.throws(()=>decodeKitchenRecovery(raw,kitchenRecoveryKey("other",actor),actor));
 assert.throws(()=>decodeKitchenRecovery(raw,recoveryKey,{...actor,branchId:"other"}));
 for(const request of [{...savedChange,path:"/v1/payments"+scope},{...savedChange,body:{...savedChange.body,expectedRevision:-1}},{...savedChange,body:{...savedChange.body,action:"CLOSE"}},{...savedCreate,body:{...savedCreate.body,lines:[]}}])
  assert.throws(()=>decodeKitchenRecovery(JSON.stringify({key:recoveryKey,request}),recoveryKey,actor));
 assert.throws(()=>decodeKitchenRecovery("{",recoveryKey,actor));
});
test("storage failures cannot be reported as a saved recovery",()=>{
 const store=storageForTest();
 assert.throws(()=>persistKitchenRecovery({...store,setItem:()=>{}},recoveryKey,actor,savedChange));
});

test("pickup announcement speaks only a confirmed ready ticket code, not private details",()=>{
 const ready={...original,pickupNumber:"QA-390",state:"READY",revision:3,stations:{KITCHEN:"READY"}} as unknown as import("@tradeos/contracts").KitchenTicket;
 assert.equal(kitchenPickupAnnouncement(ready,ready,actor),"Pickup Q A 3 9 0. Your order is ready.");
 for(const bad of [{...ready,state:"SERVED"},{...ready,branchId:"other"},{...ready,revision:4},{...ready,pickupNumber:"QA-391"},{...ready,stations:{KITCHEN:"READY",BAR:"PREPARING"}}])
  assert.equal(kitchenPickupAnnouncement(ready,bad,actor),null);
 for(const code of ["Customer Name","Alice","123\n456","ABC-","1234567890123456789012345"]){
  const bad={...ready,pickupNumber:code};
  assert.equal(kitchenPickupAnnouncement(bad,bad,actor),null);
 }
});
