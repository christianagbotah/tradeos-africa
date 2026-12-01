import {useEffect,useRef,useState} from "react";
import type {DesktopRuntime} from "../lib/desktop-runtime.js";
type Evidence=Awaited<ReturnType<DesktopRuntime["getHeldReceiptEvidence"]>>;
export function HeldReceiptEvidencePanel({runtime,online,disabled}:{runtime:DesktopRuntime;online:boolean;disabled:boolean}){
 const [busy,setBusy]=useState(false),[data,setData]=useState<Evidence|null>(null),[error,setError]=useState(false);
 const generation=useRef(0),lock=useRef(false);
 useEffect(()=>{++generation.current;lock.current=false;setData(null);setError(false);setBusy(false);return()=>{++generation.current;};},[runtime,online]);
 async function load(){
  if(!online||disabled||lock.current)return;
  const n=++generation.current;lock.current=true;setBusy(true);setData(null);setError(false);
  try{const result=await runtime.getHeldReceiptEvidence();if(n===generation.current)setData(result);}
  catch{if(n===generation.current)setError(true);}
  finally{if(n===generation.current){lock.current=false;setBusy(false);}}
 }
 return <section className="dsk-card"><h3>Check held receipt evidence</h3><p>Read-only server receipt lookup for original references on this installation and branch. No replay or deletion.</p>
 <button type="button" className="dsk-btn dsk-btn--outline" disabled={!online||disabled||busy} onClick={()=>void load()}>{busy?"Checking…":"Check original references"}</button>
 {error&&<p role="alert">Evidence could not be verified. Preserve local records and contact an authorized administrator.</p>}
 {online&&data&&<><p>{data.total} held records on this device and branch · {data.items.length} checked{data.unqueryable?" · "+data.unqueryable+" require manual reference review":""}.</p>
 {data.items.length>0&&<div className="dsk-table__wrap"><table className="dsk-table"><thead><tr><th>Original reference</th><th>Server receipt status</th><th>Received</th></tr></thead><tbody>{data.items.map(x=><tr key={x.clientMutationId}><td>{x.clientMutationId}</td><td>{x.receiptStatus.replaceAll("_"," ")}</td><td>{x.receivedAt??"—"}</td></tr>)}</tbody></table></div>}
 <p>Receipt status alone does not verify the original local payload. Not found on this device is not proof of non-posting. Never create a replacement transaction from this evidence alone.</p></>}
 </section>;
}
