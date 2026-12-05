import {describe,it,expect} from "vitest";
import {NativeSessionFence} from "./session-fence.js";
const old={accessToken:"old",refreshToken:"old-refresh"},rotated={accessToken:"rotated",refreshToken:"rotated-refresh"},next={accessToken:"new-user",refreshToken:"new-user-refresh"};
function fixture(){
 let tokens:typeof old|null=old;
 const store={load:async()=>tokens,save:async(v:typeof old)=>{tokens=v;},clear:async()=>{tokens=null;}};
 const fence=new NativeSessionFence(store,()=>Error("Expired"));
 return {fence,store,current:()=>tokens};
}
describe("Native session fence",()=>{
 it("coalesces same-generation rotation and rejects unrelated stored tokens",async()=>{
  const {fence,store,current}=fixture();
  const a=await fence.capture(),b=await fence.capture();
  let calls=0;
  const rotate=async()=>{calls++;return rotated;};
  const result=await Promise.all([fence.refresh(a,rotate),fence.refresh(b,rotate)]);
  expect(result.map(r=>r.tokens)).toEqual([rotated,rotated]);expect(calls).toBe(1);expect(current()).toEqual(rotated);
  await store.save(next);
  await expect(fence.refresh(result[0]!,rotate)).rejects.toThrow("Expired");
  expect(current()).toEqual(next);
 });
 it("cannot resurrect an earlier session after sign-out or clear a later login",async()=>{
  for(const response of [rotated,null]){
   const {fence,store,current}=fixture();const original=await fence.capture();
   let release!:(v:typeof old|null)=>void,started!:()=>void;
   const entered=new Promise<void>(r=>{started=r;});
   const pending=fence.refresh(original,()=>{started();return new Promise(r=>{release=r;});});
   const rejected=expect(pending).rejects.toThrow("Expired");
   await entered;
   await fence.transition(async()=>{await store.clear();return {value:undefined,activate:false};});
   await fence.transition(async()=>{await store.save(next);return {value:undefined,activate:true};});
   release(response);await rejected;
   expect(current()).toEqual(next);await expect(fence.assert(original)).rejects.toThrow("Expired");
  }
 });
});
