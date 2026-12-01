import {useEffect,useRef,useState} from "react";
import type {DesktopRuntime,DesktopReadyState} from "../lib/desktop-runtime.js";
import {IconRefresh} from "../components/icons.js";
import {HeldReceiptEvidencePanel} from "./HeldReceiptEvidencePanel.js";
import {AccessState} from "../components/AccessState.js";
type Review=Awaited<ReturnType<DesktopRuntime["getQueueReview"]>>;
export function SyncReview({runtime,ready,online,demoMode,onSignIn}:{runtime:DesktopRuntime|null;ready:DesktopReadyState|null;online:boolean;demoMode:boolean;onSignIn:()=>void}){
 const [review,setReview]=useState<Review|null>(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[error,setError]=useState(false);
 const alive=useRef(true),lock=useRef(false);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 async function load(){
  if(!runtime||!ready)return;
  try{const next=await runtime.getQueueReview();if(alive.current){setReview(next);setError(false);}}
  catch{if(alive.current){setReview(null);setError(true);}}
 }
 useEffect(()=>{void load();},[runtime,ready?.queue.pending,ready?.queue.failed,ready?.queue.blocked]);
 async function sync(){
  if(lock.current||!online||!runtime||!ready)return;
  lock.current=true;setBusy(true);setNotice("");
  try{
   const summary=await runtime.flush(true);
   if(alive.current)setNotice("Attempted "+summary.attempted+" · applied "+summary.applied+" · received/pending "+summary.received+" · rejected "+summary.rejected+". Remaining device-wide pending: "+summary.pending+".");
  }catch{if(alive.current)setNotice("Synchronization could not be confirmed. The original local queue is preserved. Reconnect or reauthenticate before checking again.");}
  finally{await load();lock.current=false;if(alive.current)setBusy(false);}
 }
 return <div className="dsk-screen"><div className="dsk-screen__head"><div><div className="dsk-screen__eyebrow">Durable local transaction evidence</div><h1 className="dsk-screen__title">Sync & review</h1><p className="dsk-screen__subtitle">Pending records retain their original IDs. Rejected records are preserved for reconciliation.</p></div></div>
 {demoMode?<p>Demo mode does not synchronize business transactions.</p>:!runtime||!ready?<AccessState kind="sign-in-required" onSignIn={onSignIn}/>:<>
  <p>Current branch: <strong>{ready.branch.name}</strong>. Synchronization submits only records captured by this operator in this branch. Records without verified original operator attribution are held for reconciliation.</p>
  <div className="dsk-cmdbar"><button type="button" className="dsk-btn dsk-btn--outline" disabled={busy} onClick={()=>void load()}><IconRefresh width={16} height={16}/>Refresh local queue</button><button type="button" className="dsk-btn dsk-btn--gold" disabled={busy||!online||!review?.pending.some(m=>m.ready)} onClick={()=>void sync()}>{busy?"Synchronizing…":"Sync current branch"}</button></div>
  {["OWNER","ADMIN","MANAGER","ACCOUNTANT"].includes(ready.membership.role)&&<HeldReceiptEvidencePanel runtime={runtime} online={online} disabled={busy}/>}
  {notice&&<p role="status">{notice}</p>}
  {!online&&<p>Offline or network paused. Pending records remain on this device.</p>}
  {error?<p role="alert">The local queue could not be verified. Do not reset or delete it.</p>:!review?<p role="status">Reading local queue…</p>:<>
   <p>{review.pending.length} pending · {review.failed.length} rejected in this branch. Other workspace or operator records: {review.otherPending} pending · {review.otherFailed} rejected; details are not displayed or submitted here.</p>
   {(review.unattributedPending>0||review.unattributedFailed>0)&&<p role="alert">Legacy records in this branch: {review.unattributedPending} pending · {review.unattributedFailed} rejected without original operator attribution. Contact your administrator for supervised reconciliation. Do not clear local storage or re-enter these transactions.</p>}
   <div className="dsk-card"><div className="dsk-card__head"><h3>Pending original submissions</h3></div>{review.pending.length===0?<p>No pending records in this branch.</p>:<div className="dsk-table__wrap"><table className="dsk-table"><thead><tr><th>Reference</th><th>Type</th><th>Recorded</th><th>State</th></tr></thead><tbody>{review.pending.map(m=><tr key={m.id}><td>{m.id.slice(0,8)}</td><td>{m.type.replaceAll("_"," ")}</td><td>{m.occurredAt}</td><td>{m.ready?"Queued":"Scope review"}</td></tr>)}</tbody></table></div>}</div>
   <div className="dsk-card"><div className="dsk-card__head"><h3>Rejected submissions</h3></div>{review.failed.length===0?<p>No rejected records in this branch.</p>:<div className="dsk-table__wrap"><table className="dsk-table"><thead><tr><th>Reference</th><th>Type</th><th>Review code</th></tr></thead><tbody>{review.failed.map(m=><tr key={m.id}><td>{m.id.slice(0,8)}</td><td>{m.type.replaceAll("_"," ")}</td><td>{m.code}</td></tr>)}</tbody></table></div>}<p>Check server records and obtain authorized reconciliation before retrying or replacing a rejected transaction. This screen does not delete or create replacement IDs.</p></div>
  </>}
 </>}
 </div>;
}
