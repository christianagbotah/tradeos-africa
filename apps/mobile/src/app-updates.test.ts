import {describe,it,expect,vi} from "vitest";
import {installedUpdateBuild,selectAndroidUpdate,canOfferUpdate,sameAndroidUpdate,createAndroidUpdateChecker,type AndroidUpdate} from "./app-updates";
const sha="abcdef123456"+"a".repeat(28);
function release(n:number){
 const tag="android-update-preview-"+n+"-"+sha.slice(0,12);
 return {tag_name:tag,draft:false,prerelease:true,target_commitish:sha,assets:[{name:"TradeOS-Africa-Update.apk",state:"uploaded",size:70000000,digest:"sha256:"+"a".repeat(64),browser_download_url:"https://github.com/christianagbotah/tradeos-africa/releases/download/"+tag+"/TradeOS-Africa-Update.apk"},{name:"SHA256SUMS.txt",state:"uploaded",size:92,digest:"sha256:"+"b".repeat(64),browser_download_url:"https://github.com/christianagbotah/tradeos-africa/releases/download/"+tag+"/SHA256SUMS.txt"}]};
}
describe("Android update discovery",()=>{
 it("selects only newer signed-channel release identifiers",()=>{
  expect(installedUpdateBuild(undefined)).toBeNull();expect(installedUpdateBuild("1")).toBeNull();
  expect(selectAndroidUpdate([release(10001),release(10003),release(10002)],10001)?.build).toBe(10003);
  expect(selectAndroidUpdate([release(10001)],10001)).toBeNull();
  expect(selectAndroidUpdate([{...release(10003),tag_name:"android-preview-abcdef123456"}],10001)).toBeNull();
 });
 it("rejects drafts, non-pinned commits and unexpected download hosts",()=>{
  const r=release(10003);
  expect(selectAndroidUpdate([{...r,draft:true},{...r,target_commitish:"main"},{...r,assets:[{...r.assets[0],browser_download_url:"https://other.test/app.apk"},r.assets[1]]}],10001)).toBeNull();
 });
 it("rejects multiple APK assets and conflicting identities for the newest build",()=>{
  const r=release(10003);
  expect(selectAndroidUpdate([{...r,assets:[...r.assets,r.assets[0]]}],10001)).toBeNull();
  const changed={...r,assets:[{...r.assets[0],size:71000000},r.assets[1]]};
  expect(()=>selectAndroidUpdate([r,changed],10001)).toThrow(/conflicting/i);
  expect(selectAndroidUpdate([r,r],10001)?.build).toBe(10003);
  expect(()=>selectAndroidUpdate([r,{...r,assets:[{...r.assets[0],digest:"sha256:"+"c".repeat(64)},r.assets[1]]}],10001)).toThrow(/conflicting/i);
 });
 it("compares the full release identity before download",()=>{
  const r=selectAndroidUpdate([release(10003)],10001)!;
  expect(sameAndroidUpdate(r,{...r})).toBe(true);
  expect(sameAndroidUpdate(r,null)).toBe(false);
  for(const changed of [{...r,size:r.size+1},{...r,commit:r.commit.slice(0,39)+"b"},{...r,url:r.url+"?changed=1"},{...r,tag:r.tag+"-changed"},{...r,build:r.build+1},{...r,digest:"sha256:"+"c".repeat(64)},{...r,checksumDigest:"sha256:"+"d".repeat(64)}])expect(sameAndroidUpdate(r,changed)).toBe(false);
 });
 it("does not offer installation during checkout or unsynced work",()=>{
  expect(canOfferUpdate(true,0,0,false)).toBe(true);
  expect(canOfferUpdate(true,1,0,false)).toBe(false);
  expect(canOfferUpdate(true,0,1,false)).toBe(false);
  expect(canOfferUpdate(true,0,0,true)).toBe(false);
  expect(canOfferUpdate(true,0,0,false,1)).toBe(false);
  expect(canOfferUpdate(true,0,0,false,0,1)).toBe(false);
 });
});

it("requires exact digest-bearing APK and checksum asset identities",()=>{
 const r=release(10003);
 for(const assets of [[{...r.assets[0],digest:null},r.assets[1]],
   [r.assets[0],{...r.assets[1],digest:"invalid"}],
   [r.assets[0],{...r.assets[1],browser_download_url:"https://elsewhere.test/checksum"}],
   [...r.assets,r.assets[1]]]){
   expect(selectAndroidUpdate([{...r,assets}],10001)).toBeNull();
 }
});

function deferred(){
 let resolve!:(value:AndroidUpdate|null)=>void;
 let reject!:(reason:Error)=>void;
 const promise=new Promise<AndroidUpdate|null>((yes,no)=>{resolve=yes;reject=no;});
 return {promise,resolve,reject};
}
describe("Android release cache integrity",()=>{
 it("requires canonical build numbers and exact two-asset release inventory",()=>{
  expect(installedUpdateBuild("010003")).toBeNull();
  const r=release(10003);
  expect(selectAndroidUpdate([{...r,assets:[...r.assets,{name:"extra"}]}],10001)).toBeNull();
  expect(Object.isFrozen(selectAndroidUpdate([r],10001))).toBe(true);
 });
 it("coalesces a same-build request and preserves immutable successful data",async()=>{
  const d=deferred();const transport=vi.fn(()=>d.promise);
  const check=createAndroidUpdateChecker(transport,()=>100);
  const first=check(10001);expect(check(10001,true)).toBe(first);
  d.resolve(selectAndroidUpdate([release(10003)],10001));
  const result=await first;expect(Object.isFrozen(result)).toBe(true);
  expect(await check(10001)).toBe(result);expect(transport).toHaveBeenCalledTimes(1);
 });
 it("an older request cannot overwrite a newer cached result",async()=>{
  const a=deferred(),b=deferred();const transport=vi.fn((n:number)=>n===10001?a.promise:b.promise);
  const check=createAndroidUpdateChecker(transport,()=>100);
  const first=check(10001),second=check(10002);
  b.resolve(selectAndroidUpdate([release(10004)],10002));await second;
  a.resolve(selectAndroidUpdate([release(10003)],10001));await first;
  expect((await check(10002))?.build).toBe(10004);expect(transport).toHaveBeenCalledTimes(2);
 });
 it("an older failed request cannot invalidate a newer successful cache",async()=>{
  const a=deferred(),b=deferred();const transport=vi.fn((n:number)=>n===10001?a.promise:b.promise);
  const check=createAndroidUpdateChecker(transport,()=>100);
  const first=check(10001),second=check(10002);
  const failure=expect(first).rejects.toThrow("old failure");
  b.resolve(null);await second;a.reject(new Error("old failure"));await failure;
  expect(await check(10002)).toBeNull();expect(transport).toHaveBeenCalledTimes(2);
 });
 it("clock rollback, forced refresh and failed current checks invalidate stale results",async()=>{
  let time=100;const transport=vi.fn(async(_build:number)=>null as AndroidUpdate|null);
  const check=createAndroidUpdateChecker(transport,()=>time);
  await check(10001);time=99;await check(10001);await check(10001,true);
  transport.mockRejectedValueOnce(new Error("offline"));await expect(check(10001,true)).rejects.toThrow("offline");
  await check(10001);expect(transport).toHaveBeenCalledTimes(5);
  await expect(check(1)).rejects.toThrow("Invalid installed build");expect(transport).toHaveBeenCalledTimes(5);
 });
});
