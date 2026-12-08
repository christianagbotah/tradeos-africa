"use client";
import {useCallback,useEffect,useRef,useState,type ReactNode} from "react";
import {useWorkspace} from "../workspace/use-workspace";
import {getOfflineQueue,type WebSession} from "../../../lib/offline-sync";
import {readTabCheckout,clearTabCheckout,confirmTabCheckout,tabCheckoutKey} from "../../../lib/pos-tab-recovery";
import type {QueuedMutation} from "@tradeos/client-core/sync-runtime";
import {Button} from "../ui/button";
import {formatMoney} from "@tradeos/contracts";
export function TabCheckoutGuard({renderPos}:{renderPos:(refresh:()=>void)=>ReactNode}){
 const {session,queue,bump}=useWorkspace();
 if(!session)return null;
 return <Guard key={tabCheckoutKey(session)} session={session} online={queue.online} bump={bump} renderPos={renderPos}/>;
}
function Guard({session,online,bump,renderPos}:{session:WebSession;online:boolean;bump:()=>void;renderPos:(refresh:()=>void)=>ReactNode}){
 const [pending,setPending]=useState<QueuedMutation|null>(null),[ready,setReady]=useState(false),[error,setError]=useState<string|null>(null),[blocked,setBlocked]=useState(false),[busy,setBusy]=useState(false),[notice,setNotice]=useState<string|null>(null);
 const locked=useRef(false),mounted=useRef(true);
 const key=tabCheckoutKey(session);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 const refresh=useCallback(()=>{
  try{const current=getOfflineQueue().sessions.load();if(!current||tabCheckoutKey(current)!==key)throw Error("Workspace changed.");
   setPending(readTabCheckout(window.sessionStorage,current));setBlocked(false);setReady(true);
  }catch(e){setBlocked(true);setError(e instanceof Error?e.message:"Tab sale recovery unavailable.");setReady(true);}
 },[key]);
 useEffect(()=>{refresh();},[refresh]);
 async function retry(){
  if(!pending||!online||locked.current||blocked)return;locked.current=true;setBusy(true);setError(null);
  try{const queue=getOfflineQueue(),current=()=>{const s=queue.sessions.load();return mounted.current&&!!s&&tabCheckoutKey(s)===key;};
   if(!current())throw Error("Workspace changed.");
   const stored=readTabCheckout(window.sessionStorage,session);if(!stored||JSON.stringify(stored)!==JSON.stringify(pending))throw Error("Original tab sale evidence changed.");
   const response=await queue.authenticatedFetch("/v1/sync",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({mutations:[stored]})});
   if(!response.ok)throw Error("Original sale confirmation unavailable. Keep the saved request.");
   const result=confirmTabCheckout(await response.json(),stored);
   if(!current())return;
   clearTabCheckout(window.sessionStorage,session,stored);
   setNotice(result.status==="APPLIED"?"Original tab sale confirmed · "+formatMoney(result.totalMinor,session.currencyCode)+" · Receipt "+result.saleId:"Original tab sale rejected: "+result.message);
   setPending(null);bump();
  }catch(e){if(mounted.current)setError(e instanceof Error?e.message:"Original sale confirmation unavailable.");}finally{locked.current=false;if(mounted.current)setBusy(false);}
 }
 if(!ready)return <p role="status">Checking unconfirmed tab sales…</p>;
 if(pending||blocked)return <section className="tos-page"><h1>Unconfirmed tab sale</h1><p>Recover the original request before starting another sale. Do not repeat the order or issue more goods.</p>{pending?<p>Reference: {pending.clientMutationId}</p>:null}{error?<p role="alert">{error}</p>:null}<Button variant="primary" disabled={!pending||!online||busy||blocked} onClick={()=>void retry()}>Retry original tab sale</Button></section>;
 return <>{notice?<div className="tos-callout" role="status">{notice}<Button variant="outline" onClick={()=>setNotice(null)}>Dismiss</Button></div>:null}{renderPos(refresh)}</>;
}
