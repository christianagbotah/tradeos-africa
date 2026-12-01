import {describe,it,expect} from "vitest";
import {DesktopRuntime} from "./desktop-runtime.js";
import type {QueueSnapshot} from "@tradeos/client-core/sync-runtime";
const business="11111111-1111-4111-8111-111111111111",main="22222222-2222-4222-8222-222222222222",second="33333333-3333-4333-8333-333333333333",inactive="44444444-4444-4444-8444-444444444444";
function fixture(){
 let saved:QueueSnapshot|null=null,selection:{businessId:string;branchId:string}|null=null;
 const member={businessId:business,businessStatus:"ACTIVE",businessName:"Sample",role:"OWNER",staffId:"staff"};
 const user={id:"operator",displayName:"Synthetic"};
 const context={business:{id:business,status:"ACTIVE",currencyCode:"GHS"},membership:{role:"OWNER",staffId:"staff"},branches:[{id:main,active:true,code:"MAIN",name:"Main"},{id:second,active:true,code:"SECOND",name:"Second"},{id:inactive,active:false,code:"CLOSED",name:"Closed"}]};
 const runtime=new DesktopRuntime({api:{async getMe(){return {user,memberships:[member]};},async getBusinessContext(){return context;},async getWorkspaceOptions(_actor:string,id:string){if(id!==business)throw Error("Forbidden");return {me:{user,memberships:[member]},context};}},persistence:{async loadWorkspaceSelection(){return selection;},async saveWorkspaceSelection(value:typeof selection){selection=value;}},queueStorage:{async load(){return saved;},async save(value:QueueSnapshot){saved=value;}},now:()=>"2026-12-01T00:00:00Z",createMutationId:()=>"new"} as unknown as ConstructorParameters<typeof DesktopRuntime>[0]);
 return {runtime,selection:()=>selection};
}
describe("Desktop workspace selector",()=>{
 it("verifies active branches and preserves queued records when changing workspace",async()=>{
  const {runtime,selection}=fixture();await runtime.bootstrap();
  await runtime.queue.enqueue({clientId:"device",clientMutationId:"original",businessId:business,branchId:main,mutationType:"SALE_CREATE",occurredAt:"2026-12-01T00:00:00Z",payload:{}});
  expect((await runtime.inspectWorkspace(business)).branches.map(b=>b.id)).toEqual([main,second]);
  await expect(runtime.switchWorkspace(business,inactive)).rejects.toThrow(/authorized active/);
  expect(runtime.getCurrentReadyState()?.branch.id).toBe(main);
  const switched=await runtime.switchWorkspace(business,second);
  expect(switched.branch.id).toBe(second);expect(switched.queue).toMatchObject({pending:1,blocked:1});
  expect(selection()).toEqual({businessId:business,branchId:second});
  expect((await runtime.queue.getSnapshot()).pending.map(m=>m.clientMutationId)).toEqual(["original"]);
  expect((await runtime.getQueueReview()).otherPending).toBe(1);
 });
});
