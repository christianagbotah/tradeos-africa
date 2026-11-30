import {describe,expect,it} from "vitest";
import {beginUpdateOperation,inspectUpdateSafety,registerUpdateDraft,trackUpdateOperation,LEGACY_STORAGE_KEY,STORAGE_KEY_PREFIX} from "./update-safety";
function storage(values:Record<string,string>){
 return {length:Object.keys(values).length,key:(i:number)=>Object.keys(values)[i]??null,getItem:(k:string)=>values[k]??null};
}
const snapshot=(pending:unknown[]=[],failed:unknown[]=[])=>JSON.stringify({pending,failed});
describe("Browser deployment reload safety",()=>{
 it("checks every business and legacy queue, not only the current workspace",()=>{
  const empty=storage({[STORAGE_KEY_PREFIX+"a"]:snapshot(),[STORAGE_KEY_PREFIX+"b"]:snapshot()});
  expect(inspectUpdateSafety(empty,true).safe).toBe(true);
  expect(inspectUpdateSafety(empty,false).safe).toBe(false);
  const cross=storage({[STORAGE_KEY_PREFIX+"a"]:snapshot(),[STORAGE_KEY_PREFIX+"b"]:snapshot([{}],[{}]),[LEGACY_STORAGE_KEY]:snapshot([{}])});
  expect(inspectUpdateSafety(cross,true)).toMatchObject({safe:false,pending:2,failed:1});
 });
 it("fails closed on malformed or inaccessible storage without clearing it",()=>{
  for(const raw of ["{broken","",JSON.stringify({pending:[]})])expect(inspectUpdateSafety(storage({[LEGACY_STORAGE_KEY]:raw}),true)).toMatchObject({safe:false,unreadable:true});
  expect(inspectUpdateSafety({length:1,key:()=>LEGACY_STORAGE_KEY,getItem:()=>{throw Error("blocked");}},true)).toMatchObject({safe:false,unreadable:true});
 });
 it("blocks unresolved operations and registered drafts, releases only when finished",async()=>{
  const store=storage({}),finish=beginUpdateOperation(),release=registerUpdateDraft();
  try{
   expect(inspectUpdateSafety(store,true)).toMatchObject({safe:false,busy:true,draft:true});
   finish();finish();
   expect(inspectUpdateSafety(store,true)).toMatchObject({safe:false,busy:false,draft:true});
   release();
   let resolve!:()=>void;
   const work=trackUpdateOperation(()=>new Promise<void>(r=>{resolve=r;}));
   expect(inspectUpdateSafety(store,true).busy).toBe(true);
   resolve();await work;
   await expect(trackUpdateOperation(async()=>{throw Error("failed");})).rejects.toThrow("failed");
   expect(inspectUpdateSafety(store,true).safe).toBe(true);
  }finally{finish();release();}
 });
});
