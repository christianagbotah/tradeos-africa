import {describe,it,expect} from "vitest";
import {DesktopApiClient,SessionExpiredError} from "./desktop-api-client.js";
import type {SessionStore,SessionTokens} from "./session-store.js";
import type {SyncPushRequest} from "@tradeos/client-core/sync-runtime";
const b="11111111-1111-4111-8111-111111111111",branch="22222222-2222-4222-8222-222222222222",other="33333333-3333-4333-8333-333333333333";
const actor={userId:"actor",businessId:b,branchId:branch,role:"OWNER",staffId:"staff"};
const identity={user:{id:actor.userId},client:{deviceKey:"device",platform:"WINDOWS"},memberships:[{businessId:b,role:actor.role,staffId:actor.staffId,businessStatus:"ACTIVE"}]};
const tokens:SessionTokens={accessToken:"synthetic-access",refreshToken:"synthetic-refresh",accessExpiresAt:"2099-01-01T00:00:00Z",refreshExpiresAt:"2099-01-02T00:00:00Z"};
const request:SyncPushRequest={mutations:[{clientId:"device",clientMutationId:"original",businessId:b,branchId:branch,mutationType:"SALE_CREATE",occurredAt:"2026-12-01T00:00:00Z",payload:{}}]};
function fixture(fetchImpl:typeof fetch){
 let saved:SessionTokens|null=tokens;
 const store:SessionStore={async getTokens(){return saved;},async setTokens(v){saved=v;},async clearTokens(){saved=null;}};
 return {store,client:new DesktopApiClient({baseUrl:"https://example.test",sessionStore:store,platform:"WINDOWS",appVersion:"test",fetchImpl})};
}
const json=(v:unknown,status=200)=>new Response(JSON.stringify(v),{status,headers:{"content-type":"application/json"}});
describe("Desktop scoped synchronization transport",()=>{
 it("submits original mutation only in the verified branch and never retries 401",async()=>{
  const paths:string[]=[];
  const f=fixture(async(input,init)=>{
   const path=new URL(String(input)).pathname;paths.push(path);
   expect(new Headers(init?.headers).get("authorization")).toBe("Bearer synthetic-access");
   expect(init?.redirect).toBe("error");
   if(path==="/v1/me")return json(identity);
   expect(path).toBe("/v1/sync");expect(JSON.parse(String(init?.body))).toEqual(request);
   return json({error:"SESSION_EXPIRED"},401);
  });
  await expect(f.client.pushForWorkspace(actor,{mutations:[{...request.mutations[0]!,branchId:other}]})).rejects.toThrow(/workspace/i);
  expect(paths).toEqual([]);
  await expect(f.client.pushForWorkspace(actor,request)).rejects.toBeInstanceOf(SessionExpiredError);
  expect(paths).toEqual(["/v1/me","/v1/sync"]);
 });
 it("does not submit when session or staff membership changes",async()=>{
  let calls=0;
  const f=fixture(async()=>{
   calls++;await f.store.setTokens({...tokens,accessToken:"rotated",refreshToken:"rotated"});
   return json(identity);
  });
  await expect(f.client.pushForWorkspace(actor,request)).rejects.toBeInstanceOf(SessionExpiredError);expect(calls).toBe(1);
  const denied=fixture(async()=>json({...identity,memberships:[{...identity.memberships[0],staffId:"other"}]}));
  await expect(denied.client.pushForWorkspace(actor,request)).rejects.toBeInstanceOf(SessionExpiredError);
 });
});
