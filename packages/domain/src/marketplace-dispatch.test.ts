import {describe,expect,it} from "vitest";
import {createDispatchAssignment,transitionDispatch,type DispatchActor,type DispatchAssignment,type DispatchCommand,type DispatchOrderEvidence,type DispatchRiderEvidence} from "./marketplace-dispatch.js";
const now=1_800_000_000_000;
const scope={businessId:"merchant",branchId:"branch"};
const order:DispatchOrderEvidence={scope,orderId:"delivery-order",fulfillment:"DELIVERY",orderRevision:3,customerConfirmed:true,merchantConfirmed:true,stockOrCapacityVerified:true,deliveryQuoteConfirmed:true,cancelled:false};
const rider:DispatchRiderEvidence={scope,riderId:"rider",vehicleType:"MOTORBIKE",eligible:true,enabled:true,availability:"AVAILABLE",availableUntilMs:now+600000,hasOtherActiveAssignment:false,coverageVerified:true,capacityVerified:true};
const owner:DispatchActor={role:"OWNER",userId:"owner",scope};
const agent:DispatchActor={role:"RIDER",userId:"user",riderId:"rider",scope};
const system:DispatchActor={role:"SYSTEM",scope};
const initial=()=>createDispatchAssignment(order,now);
const step=(assignment:DispatchAssignment,actor:DispatchActor,command:DispatchCommand,nowMs=now+1,evidence=order)=>transitionDispatch({assignment,actor,command,nowMs,order:evidence});
const offer=()=>step(initial(),owner,{kind:"OFFER",expectedRevision:1,rider}).assignment;
describe("delivery dispatch assignment policy",()=>{
 it("requires explicit delivery confirmation and authoritative capacity, not a pickup",()=>{
  for(const patch of [{fulfillment:"PICKUP_REQUEST"},{customerConfirmed:false},{merchantConfirmed:false},{stockOrCapacityVerified:false},{deliveryQuoteConfirmed:false},{cancelled:true},{orderRevision:0}])expect(()=>createDispatchAssignment({...order,...patch} as DispatchOrderEvidence,now)).toThrow();
  expect(initial()).toMatchObject({state:"READY",riderId:null,revision:1,orderRevision:3});
 });
 it("offers to an eligible rider and accepts once with an audit event, without payment or location authority",()=>{
  const first=initial(),o=step(first,owner,{kind:"OFFER",expectedRevision:1,rider});
  expect(first.state).toBe("READY");
  expect(o.assignment).toMatchObject({state:"OFFERED",riderId:"rider",revision:2,offerExpiresAtMs:now+300001});
  expect(o.event).toMatchObject({kind:"OFFER",revision:2,actorUserId:"owner",riderId:"rider"});
  const accepted=step(o.assignment,agent,{kind:"ACCEPT",expectedRevision:2,rider},now+2);
  expect(accepted).toMatchObject({assignment:{state:"ACCEPTED",revision:3,offerExpiresAtMs:null,riderId:"rider"},event:{actorRole:"RIDER",actorUserId:"user",kind:"ACCEPT"},authorizedToCollect:false,authorizedToShareLocation:false});
  expect(()=>step(accepted.assignment,agent,{kind:"ACCEPT",expectedRevision:2,rider},now+3)).toThrow(/Refresh/);
  expect(()=>step(accepted.assignment,owner,{kind:"CANCEL",expectedRevision:3},now+3)).toThrow(/separate/);
 });
 it("rejects cross-tenant, cross-branch, wrong rider and untrusted role actions",()=>{
  const other={...scope,branchId:"other"};
  expect(()=>step(initial(),{...owner,scope:other},{kind:"OFFER",expectedRevision:1,rider})).toThrow(/scope/);
  expect(()=>step(initial(),owner,{kind:"OFFER",expectedRevision:1,rider:{...rider,scope:other}})).toThrow(/scope/);
  expect(()=>step(offer(),{...agent,riderId:"other"},{kind:"ACCEPT",expectedRevision:2,rider})).toThrow(/Only/);
  expect(()=>step(offer(),agent,{kind:"ACCEPT",expectedRevision:2,rider:{...rider,riderId:"other"}})).toThrow(/match/);
  expect(()=>step(initial(),agent,{kind:"OFFER",expectedRevision:1,rider})).toThrow(/Owner/);
  expect(()=>step(offer(),owner,{kind:"EXPIRE",expectedRevision:2},now+400000)).toThrow(/worker/);
  expect(()=>step(initial(),owner,{kind:"OFFER",expectedRevision:1,rider},now+1,{...order,scope:other})).toThrow(/scope/);
 });
 it("rechecks order revision and rider capacity, coverage, availability and active work at both stages",()=>{
  for(const patch of [{enabled:false},{eligible:false},{availability:"OFF_DUTY"},{availableUntilMs:now},{hasOtherActiveAssignment:true},{coverageVerified:false},{capacityVerified:false},{vehicleType:"UNKNOWN"}]){
   const unavailable={...rider,...patch} as DispatchRiderEvidence;
   expect(()=>step(initial(),owner,{kind:"OFFER",expectedRevision:1,rider:unavailable})).toThrow(/verified/);
   expect(()=>step(offer(),agent,{kind:"ACCEPT",expectedRevision:2,rider:unavailable},now+2)).toThrow(/verified/);
  }
  expect(()=>step(offer(),agent,{kind:"ACCEPT",expectedRevision:2,rider},now+2,{...order,orderRevision:4})).toThrow(/changed/);
  expect(()=>step(offer(),agent,{kind:"ACCEPT",expectedRevision:2,rider},now+2,{...order,cancelled:true})).toThrow(/confirmed/);
 });
 it("expires an offer at the earlier duty boundary and only the worker can release it",()=>{
  const o=step(initial(),owner,{kind:"OFFER",expectedRevision:1,rider:{...rider,availableUntilMs:now+1000}}).assignment;
  expect(o.offerExpiresAtMs).toBe(now+1000);
  expect(()=>step(o,agent,{kind:"ACCEPT",expectedRevision:2,rider},now+1000)).toThrow(/not active/);
  expect(()=>step(o,system,{kind:"EXPIRE",expectedRevision:2},now+999)).toThrow(/not expired/);
  expect(step(o,system,{kind:"EXPIRE",expectedRevision:2},now+1000)).toMatchObject({assignment:{state:"READY",riderId:null,offerExpiresAtMs:null,revision:3},event:{riderId:"rider",actorUserId:null}});
 });
 it("supports explicit decline and withdrawal without losing audit identity, and terminal cancellation",()=>{
  const o=offer();
  for(const [actor,kind] of [[agent,"DECLINE"],[owner,"WITHDRAW"]] as const){
   const result=step(o,actor,{kind,expectedRevision:2},now+2);
   expect(result).toMatchObject({assignment:{state:"READY",riderId:null,revision:3},event:{riderId:"rider",kind}});
   expect(step(result.assignment,owner,{kind:"OFFER",expectedRevision:3,rider},now+3).assignment.state).toBe("OFFERED");
  }
  const cancelled=step(o,owner,{kind:"CANCEL",expectedRevision:2},now+2).assignment;
  expect(cancelled).toMatchObject({state:"CANCELLED",riderId:null,revision:3});
  expect(()=>step(cancelled,owner,{kind:"OFFER",expectedRevision:3,rider},now+3)).toThrow(/terminal/);
 });
 it("rejects malformed stored states, stale revisions, unknown actions and time reversal",()=>{
  expect(()=>step({...initial(),riderId:"rider"},owner,{kind:"OFFER",expectedRevision:1,rider})).toThrow(/Inactive/);
  expect(()=>step(initial(),owner,{kind:"OFFER",expectedRevision:2,rider})).toThrow(/Refresh/);
  expect(()=>step(initial(),owner,{kind:"OFFER",expectedRevision:1,rider},now-1)).toThrow(/time/);
  expect(()=>step(initial(),owner,{kind:"NOOP",expectedRevision:1} as unknown as DispatchCommand)).toThrow(/Unknown/);
 });
});
