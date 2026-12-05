import {describe,it,expect} from "vitest";
import {DesktopRuntime} from "./desktop-runtime.js";
import type {QueueSnapshot,SyncPushRequest} from "@tradeos/client-core/sync-runtime";
const b="11111111-1111-4111-8111-111111111111",branch="22222222-2222-4222-8222-222222222222",other="33333333-3333-4333-8333-333333333333";
const member={businessId:b,businessStatus:"ACTIVE",role:"OWNER",staffId:"staff"};
const user={id:"user",displayName:"Synthetic",email:null,phoneE164:null};
function harness(){
 let storage:QueueSnapshot|null=null,release!:()=>void,entered!:()=>void;
 const waiting=new Promise<void>(resolve=>{entered=resolve;});
 const blocked=new Promise<void>(resolve=>{release=resolve;});
 let logoutCalls=0;
 const runtime=new DesktopRuntime({
  api:{async getMe(){return {user,memberships:[member]};},async getBusinessContext(){return {business:{id:b,currencyCode:"GHS"},membership:{role:"OWNER",staffId:"staff"},branches:[{id:branch,active:true,code:"MAIN"}]};},async logout(){logoutCalls++;},async pushForWorkspace(_actor:unknown,request:SyncPushRequest){entered();await blocked;return {events:[],mutationResults:request.mutations.map(m=>({clientMutationId:m.clientMutationId,status:"APPLIED",serverReceivedAt:"2026-12-01T00:00:00Z"}))};}},
  persistence:{async loadWorkspaceSelection(){return null;},async saveWorkspaceSelection(){}},
  queueStorage:{async load(){return storage;},async save(s:QueueSnapshot){storage=s;}},
  now:()=>"2026-12-01T00:00:00Z",createMutationId:()=>"new"
 } as unknown as ConstructorParameters<typeof DesktopRuntime>[0]);
 return {runtime,waiting,release,logoutCalls:()=>logoutCalls};
}
describe("Desktop durable queue workspace boundary",()=>{
 it("holds sign-out and bootstrap during sync and does not submit another branch",async()=>{
  const f=harness();await f.runtime.bootstrap();
  for(const [id,scope] of [["current",branch],["other",other]] as const)await f.runtime.queue.enqueue({clientId:"device",capturedBy:{userId:user.id,role:member.role,staffId:member.staffId},clientMutationId:id,businessId:b,branchId:scope,mutationType:"SALE_CREATE",occurredAt:"2026-12-01T00:00:00Z",payload:{}});
  const review=await f.runtime.getQueueReview();
  expect(review.pending.map(m=>m.id)).toEqual(["current"]);expect(review.otherPending).toBe(1);
  const run=f.runtime.flush(true);await f.waiting;
  await expect(f.runtime.logout()).rejects.toThrow(/wait/i);
  await expect(f.runtime.bootstrap()).rejects.toThrow(/wait/i);
  expect(f.logoutCalls()).toBe(0);
  f.release();expect(await run).toMatchObject({applied:1,pending:1,blocked:1});
  await f.runtime.logout();expect(f.logoutCalls()).toBe(1);
  expect((await f.runtime.queue.getSnapshot()).pending.map(m=>m.clientMutationId)).toEqual(["other"]);
 });
});
