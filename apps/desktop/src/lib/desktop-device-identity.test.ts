import {describe,it,expect} from "vitest";
import {DesktopApiClient,SessionExpiredError} from "./desktop-api-client.js";
import type {SessionStore,SessionTokens} from "./session-store.js";
import {DesktopPersistence,MemoryStringStorage,AsyncQueueSnapshotStorage} from "./desktop-persistence.js";
const b="11111111-1111-4111-8111-111111111111",branch="22222222-2222-4222-8222-222222222222";
const tokens:SessionTokens={accessToken:"test-access",refreshToken:"test-refresh",accessExpiresAt:"2099-01-01T00:00:00Z",refreshExpiresAt:"2099-01-02T00:00:00Z"};
const mutation={clientId:"desktop-legacy",clientMutationId:"original",businessId:b,branchId:branch,mutationType:"SALE_CREATE",occurredAt:"2026-12-01T00:00:00Z",payload:{}};
const json=(v:unknown)=>new Response(JSON.stringify(v),{headers:{"content-type":"application/json"}});
function fixture(fetchImpl:typeof fetch,deviceKey?:string){
 let active:SessionTokens|null=null;
 const store:SessionStore={async getTokens(){return active;},async setTokens(v){active=v;},async clearTokens(){active=null;}};
 return {store,client:new DesktopApiClient({baseUrl:"https://example.test",platform:"MACOS",appVersion:"0.0.1",sessionStore:store,fetchImpl,...(deviceKey?{deviceKey}:{})})};
}
describe("Desktop authentication device identity",()=>{
 it("passes the durable device key and actual client platform to the required login contract",async()=>{
  const storage=new MemoryStringStorage();
  let created=0;
  const persistence=new DesktopPersistence(storage,()=>{created++;return "installation";});
  const [first,second]=await Promise.all([persistence.getOrCreateDeviceKey(),persistence.getOrCreateDeviceKey()]);
  expect(first).toBe("desktop-installation");expect(second).toBe(first);expect(created).toBe(1);
  const f=fixture(async(url,init)=>{
   expect(String(url)).toContain("/v1/auth/login");
   expect(JSON.parse(String(init?.body))).toMatchObject({deviceKey:first,platform:"MACOS",appVersion:"0.0.1"});
   return json({user:{id:"operator"},session:tokens});
  },first);
  await f.client.login("owner@example.test","synthetic-password");expect(await f.store.getTokens()).toEqual(tokens);
  const absent=fixture(async()=>{throw Error("Unexpected network call");});
  await expect(absent.client.login("owner@example.test","synthetic-password")).rejects.toThrow(/installation identity/i);
 });
 it("does not manufacture replacement identity when original queued transactions exist",async()=>{
  const storage=new MemoryStringStorage(),queue=new AsyncQueueSnapshotStorage(storage);
  await queue.save({pending:[mutation],failed:[]});
  const persistence=new DesktopPersistence(storage,()=>"replacement");
  await expect(persistence.getOrCreateDeviceKey()).rejects.toThrow(/identity is missing/i);
  expect((await queue.load())?.pending).toEqual([mutation]);
 });
 it("rejects a mismatched authenticated device before submitting economic data",async()=>{
  let calls=0;
  const f=fixture(async()=>{calls++;return json({user:{id:"operator"},client:{deviceKey:"another-device",platform:"MACOS"},memberships:[{businessId:b,role:"OWNER",staffId:"staff",businessStatus:"ACTIVE"}]});},"desktop-legacy");
  await f.store.setTokens(tokens);
  await expect(f.client.getMe()).rejects.toBeInstanceOf(SessionExpiredError);
  await expect(f.client.pushForWorkspace({userId:"operator",businessId:b,branchId:branch,role:"OWNER",staffId:"staff"},{mutations:[mutation]})).rejects.toThrow(/device/i);
  expect(calls).toBe(2);
 });
});
