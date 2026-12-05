import {useEffect,useRef,useState} from "react";
import type {DesktopReadyState,DesktopRuntime} from "../lib/desktop-runtime.js";
import {IconClose} from "./icons.js";

type Options=Awaited<ReturnType<DesktopRuntime["inspectWorkspace"]>>;
export function WorkspaceDialog({runtime,ready,online,onClose,onApply}:{runtime:DesktopRuntime;ready:DesktopReadyState;online:boolean;onClose:()=>void;onApply:(business:string,branch:string)=>Promise<void>}){
 const [business,setBusiness]=useState(ready.business.id),[branch,setBranch]=useState(ready.branch.id);
 const [options,setOptions]=useState<{business:string;value:Options}|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false),[revision,setRevision]=useState(0);
 const lock=useRef(false),alive=useRef(true);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 useEffect(()=>{
  if(!online)return;
  let active=true;setError("");
  void runtime.inspectWorkspace(business).then(value=>{
   if(!active)return;
   setOptions({business,value});
   setBranch(old=>value.branches.some(b=>b.id===old)?old:"");
  }).catch(()=>{if(active)setError("Could not verify this workspace. Reconnect or select another business.");});
  return()=>{active=false;};
 },[runtime,business,online,revision]);
 const valid=online&&options?.business===business&&!error&&options.value.branches.some(b=>b.id===branch);
 const changed=business!==ready.business.id||branch!==ready.branch.id;
 async function apply(){
  if(lock.current||!valid||!changed)return;
  lock.current=true;setBusy(true);setError("");
  try{await onApply(business,branch);}
  catch(e){if(alive.current)setError(e instanceof Error?e.message:"Workspace switch could not be verified.");}
  finally{lock.current=false;if(alive.current)setBusy(false);}
 }
 return <div className="dsk-dialog-overlay"><div className="dsk-dialog" role="dialog" aria-modal="true" aria-labelledby="workspace-dialog-title">
  <div className="dsk-dialog__head"><h2 id="workspace-dialog-title" className="dsk-dialog__title">Switch workspace</h2><button className="dsk-dialog__close" type="button" aria-label="Close workspace selector" disabled={busy} onClick={onClose}><IconClose width={16} height={16}/></button></div>
  <div className="dsk-dialog__body">
   <p>Currently working in <strong>{ready.business.name} · {ready.branch.name}</strong>.</p>
   <p>Saved pending and rejected transactions remain on this device in their original workspace. Unsubmitted carts and forms will be cleared when you switch.</p>
   {!online&&<p role="alert">An online connection is required to verify business and branch access.</p>}
   {error&&<p role="alert">{error}</p>}
   <label>Business <select className="dsk-input" autoFocus disabled={busy||!online||!options} value={business} onChange={e=>{setBusiness(e.target.value);setBranch("");setError("");}}>{options?.value.memberships.map(m=><option key={m.id} value={m.id}>{m.name} · {m.role}</option>)??<option value={ready.business.id}>{ready.business.name}</option>}</select></label>
   <label>Branch <select className="dsk-input" disabled={busy||!online||options?.business!==business} value={branch} onChange={e=>setBranch(e.target.value)}><option value="">Select an active branch</option>{options?.business===business&&options.value.branches.map(b=><option key={b.id} value={b.id}>{b.name} · {b.code}</option>)}</select></label>
   {online&&options?.business!==business&&!error&&<p role="status">Verifying available branches…</p>}
   {error&&<button type="button" className="dsk-btn dsk-btn--outline" disabled={busy||!online} onClick={()=>setRevision(n=>n+1)}>Retry verification</button>}
  </div>
  <div className="dsk-dialog__foot"><button type="button" className="dsk-btn dsk-btn--outline" disabled={busy} onClick={onClose}>Cancel</button><button type="button" className="dsk-btn dsk-btn--gold" disabled={busy||!valid||!changed} onClick={()=>void apply()}>{busy?"Verifying…":"Switch workspace"}</button></div>
 </div></div>;
}
