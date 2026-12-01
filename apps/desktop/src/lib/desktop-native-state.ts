import {isTauri} from "./tauri-api.js";
import {resolveStringStorage,type StringStorage} from "./desktop-persistence.js";

const MIGRATION="tradeos.desktop.native-state-migrated.v1";
const stateKeys=new Set(["tradeos.desktop.device.v1","tradeos.desktop.workspace.v1","tradeos.desktop.queue.v1"]);
const allowed=(key:string)=>stateKeys.has(key)||key===MIGRATION||key.startsWith("tradeos.desktop.catalog.v1:")||key.startsWith("tradeos.desktop.inventory.v1:")||/^tradeos\.desktop\.document-request\.v1:[0-9a-f-]{36}:[0-9a-f-]{36}$/i.test(key);

type NativeStore={
 get:<T>(key:string)=>Promise<T|undefined>;
 set:(key:string,value:unknown)=>Promise<void>;
 delete:(key:string)=>Promise<unknown>;
 save:()=>Promise<void>;
};

/** Non-secret application state only. Credentials remain in Stronghold.
 * All writes explicitly wait for the native plugin's save acknowledgement. */
export class NativeDesktopStringStorage implements StringStorage{
 private chain:Promise<void>=Promise.resolve();
 private poisoned=false;
 constructor(private readonly store:NativeStore){}
 private check(key:string){if(!allowed(key))throw Error("Native desktop state key is not allowed.");}
 private write(fn:()=>Promise<void>){
  const guarded=async()=>{
   if(this.poisoned)throw Error("Native desktop storage requires restart and recovery.");
   try{await fn();}catch{this.poisoned=true;throw Error("Native desktop state could not be durably saved. Preserve existing evidence and restart before retrying.");}
  };
  const next=this.chain.then(guarded,guarded);this.chain=next.then(()=>undefined,()=>undefined);return next;
 }
 async getItem(key:string):Promise<string|null>{
  this.check(key);await this.chain;
  if(this.poisoned)throw Error("Native desktop storage requires restart and recovery.");
  const value=await this.store.get<unknown>(key);
  if(value===undefined)return null;
  if(typeof value!=="string")throw Error("Native desktop state has an unexpected format. Preserve it for recovery.");
  return value;
 }
 async setItem(key:string,value:string):Promise<void>{
  this.check(key);
  await this.write(async()=>{await this.store.set(key,value);await this.store.save();});
 }
 async removeItem(key:string):Promise<void>{
  this.check(key);
  if(key==="tradeos.desktop.queue.v1"||key==="tradeos.desktop.device.v1"||key===MIGRATION)throw Error("Protected transaction identity/state cannot be deleted by this adapter.");
  await this.write(async()=>{await this.store.delete(key);await this.store.save();});
 }
}

/** One-way, non-destructive migration. Never merge ambiguous snapshots or
 * copy credential keys. Old bytes remain intact for a supervised recovery. */
export async function migrateLegacyDesktopState(native:StringStorage,legacy:Pick<Storage,"length"|"key"|"getItem">):Promise<void>{
 const marker=await native.getItem(MIGRATION);
 if(marker==="1")return;
 if(marker!==null)throw Error("Native state migration marker requires review.");
 const keys=new Set<string>();
 for(let i=0;i<legacy.length;i++){const key=legacy.key(i);if(key&&key!==MIGRATION&&allowed(key))keys.add(key);}
 const toCopy:Array<[string,string]>=[];
 for(const key of keys){
  const old=legacy.getItem(key);
  if(old===null)throw Error("Legacy desktop state changed during migration. Preserve it and retry.");
  const current=await native.getItem(key);
  if(current!==null&&current!==old)throw Error("Legacy and native desktop state conflict. Preserve both copies and request recovery.");
  if(current===null)toCopy.push([key,old]);
 }
 for(const [key,value] of toCopy){
  await native.setItem(key,value);
  if(await native.getItem(key)!==value)throw Error("Native desktop state copy could not be verified.");
 }
 // Verify all original legacy bytes still agree before marking the new store.
 for(const key of keys)if(await native.getItem(key)!==legacy.getItem(key))throw Error("Desktop state changed during migration. Preserve both copies.");
 await native.setItem(MIGRATION,"1");
 if(await native.getItem(MIGRATION)!=="1")throw Error("Native desktop state migration was not confirmed.");
}

let nativeStorage:Promise<StringStorage>|null=null;
export async function resolveDesktopStateStorage():Promise<StringStorage>{
 if(!isTauri())return resolveStringStorage();
 if(!nativeStorage)nativeStorage=(async()=>{
  const {load}=await import("@tauri-apps/plugin-store");
  const store=await load("tradeos-desktop-state-v1.json",{autoSave:false,defaults:{}});
  const native=new NativeDesktopStringStorage(store);
  if(typeof window==="undefined"||!window.localStorage)throw Error("Legacy desktop state cannot be verified.");
  await migrateLegacyDesktopState(native,window.localStorage);
  return native;
 })();
 // Native storage failure is not a reason to fall back to volatile/browser state.
 return nativeStorage;
}
