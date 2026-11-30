export const LEGACY_STORAGE_KEY="tradeos.web.mutationQueue.v1";
export const STORAGE_KEY_PREFIX="tradeos.web.mutationQueue.v2.";
type QueueStorage=Pick<Storage,"length"|"key"|"getItem">;
type Safety={pending:number;failed:number;unreadable:boolean;busy:boolean;draft:boolean;online:boolean;safe:boolean};
let activeOperations=0;
const drafts=new Set<symbol>();
/** Count both synchronous starts and unresolved promises, including rejects. */
export function beginUpdateOperation():()=>void{
 activeOperations++;
 let ended=false;
 return ()=>{if(!ended){ended=true;activeOperations--;}};
}
export async function trackUpdateOperation<T>(operation:()=>Promise<T>):Promise<T>{
 const finish=beginUpdateOperation();
 try{return await operation();}finally{finish();}
}
export function registerUpdateDraft():()=>void{
 const id=Symbol("unsaved workspace draft");
 drafts.add(id);
 return ()=>{drafts.delete(id);};
}
/** No migration, deletion or writes here. Inspect every durable queue on the
 * device, not merely the currently visible business. Unknown storage is unsafe. */
export function inspectUpdateSafety(storage:QueueStorage,online:boolean):Safety{
 let pending=0,failed=0,unreadable=false;
 try{
  const keys=new Set<string>();
  for(let i=0;i<storage.length;i++){
   const key=storage.key(i);
   if(key===null){unreadable=true;continue;}
   if(key===LEGACY_STORAGE_KEY||key.startsWith(STORAGE_KEY_PREFIX))keys.add(key);
  }
  for(const key of keys){
   const raw=storage.getItem(key);
   if(raw===null){unreadable=true;continue;}
   try{
    const data=JSON.parse(raw);
    if(!data||!Array.isArray(data.pending)||!Array.isArray(data.failed)){unreadable=true;continue;}
    pending+=data.pending.length;failed+=data.failed.length;
   }catch{unreadable=true;}
  }
 }catch{unreadable=true;}
 const busy=activeOperations>0,draft=drafts.size>0;
 return {pending,failed,unreadable,busy,draft,online,safe:online&&!unreadable&&!busy&&!draft&&pending===0&&failed===0};
}
export function browserUpdateSafety(online:boolean):Safety{
 try{return inspectUpdateSafety(window.localStorage,online);}
 catch{return {pending:0,failed:0,unreadable:true,busy:activeOperations>0,draft:drafts.size>0,online,safe:false};}
}
export function updateSafetyMessage(s:Safety):string{
 if(!s.online)return "Connect to the network before reloading.";
 if(s.unreadable)return "Local transaction storage could not be verified. Preserve it and contact support before reloading.";
 if(s.draft)return "Finish or deliberately clear the active POS cart and close checkout before reloading.";
 if(s.busy)return "A transaction or synchronization is still running. Review its result before reloading.";
 if(s.pending||s.failed)return "Resolve pending and rejected transactions across all businesses on this device before reloading.";
 return "No pending local transactions or active POS draft detected. Save any other open forms before reloading.";
}
