import {describe,it,expect} from "vitest";
import {OfflineMutationQueue,stampNativeMutation,isPersistedQueueSnapshot,selectHeldDeviceReceiptIds,type QueueSnapshot,type QueuedMutation} from "./sync-runtime.js";
const business="11111111-1111-4111-8111-111111111111",branch="22222222-2222-4222-8222-222222222222";
const actor={userId:"original-user",staffId:"original-staff",role:"CASHIER"},another={...actor,userId:"other-user",staffId:"other-staff"};
const mutation=(id:string):QueuedMutation=>({clientId:"original-device",clientMutationId:id,businessId:business,branchId:branch,mutationType:"SALE_CREATE",occurredAt:"2026-12-01T00:00:00Z",payload:{}});
describe("Native capture actor isolation",()=>{
 it("keeps legacy, other operator and changed-role records while sending only matching original records",async()=>{
  let stored:QueueSnapshot|null=null;
  const queue=new OfflineMutationQueue({async load(){return stored;},async save(s){stored=s;}},{now:()=>"2026-12-01T00:00:00Z",createMutationId:()=>"unused"});
  const records=[mutation("legacy"),stampNativeMutation(mutation("other"),another),stampNativeMutation(mutation("changed-role"),{...actor,role:"OWNER"}),stampNativeMutation(mutation("matching"),actor)];
  for(const m of records)await queue.enqueue(m);
  expect(await queue.getState(business,branch,actor)).toMatchObject({pending:4,blocked:3});
  const result=await queue.flush({activeBusinessId:business,activeBranchId:branch,activeActor:actor,online:true,transport:{async push(req){
   expect(req.mutations).toEqual([mutation("matching")]);
   return {events:[],mutationResults:[{clientMutationId:"matching",status:"APPLIED",serverReceivedAt:"2026-12-01T00:00:00Z"}]};
  }}});
  expect(result).toMatchObject({applied:1,pending:3,blocked:3});
  expect((await queue.getSnapshot()).pending).toEqual(records.slice(0,3));
  expect(isPersistedQueueSnapshot(await queue.getSnapshot())).toBe(true);
 });
 it("refuses invented replacement attribution and rejects malformed actor metadata without discarding legacy bytes",()=>{
  const m=stampNativeMutation(mutation("original"),actor);
  expect(()=>stampNativeMutation(m,another)).toThrow(/cannot be replaced/i);
  expect(()=>stampNativeMutation(mutation("unlinked"),{...actor,staffId:null})).toThrow(/staff identity/i);
  expect(isPersistedQueueSnapshot({pending:[{...m,capturedBy:{...actor,staffId:null}}],failed:[]})).toBe(false);
  expect(isPersistedQueueSnapshot({pending:[mutation("legacy")],failed:[]})).toBe(true);
 });
});

it("looks up only held original references from the current device and branch",()=>{
 const snapshot:QueueSnapshot={pending:[mutation("legacy"),stampNativeMutation(mutation("own"),actor),stampNativeMutation(mutation("another"),another),{...mutation("foreign-device"),clientId:"other"},{...mutation("foreign-branch"),branchId:"other"}],failed:[]};
 expect(selectHeldDeviceReceiptIds(snapshot,{businessId:business,branchId:branch,deviceKey:"original-device",actor})).toEqual({ids:["another","legacy"],total:2,unqueryable:0});
});
