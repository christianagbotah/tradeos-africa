"use client";
import {useEffect,useRef,useState,type FormEvent} from "react";
import Link from "next/link";
import {useWorkspace} from "../workspace/use-workspace";
import {useApiFetch} from "../../../lib/use-api-fetch";
import {getOfflineQueue} from "../../../lib/offline-sync";
import {Button} from "../ui/button";
import {StatePanel} from "../ui/state-panel";
import {salonActorMatches,type SalonActor} from "../../../lib/salon-workspace-model";
import {parseCount,verifyContainers} from "../../../lib/container-workspace-model";
import {verifyHandovers,handoverKey,decodeHandover,saveHandover,clearHandover,confirmHandover,variance,type Command} from "../../../lib/container-handover-model";
import styles from "./salon-workspace.module.css";
export function ContainerHandoverWorkspace(){
 const {session,account,role,businessContext,queue,contextBusy}=useWorkspace();
 if(!session||!account||contextBusy||businessContext?.business.id!==session.businessId)return <StatePanel variant="loading" title="Loading handovers"/>;
 if(!["OWNER","ADMIN","MANAGER"].includes(role)||businessContext.business.businessType!=="DRINKING_SPOT")return <StatePanel variant="error" title="Drinking-spot manager access required"/>;
 const branch=businessContext.branches.find(b=>b.id===session.branchId&&b.active);if(!branch)return <StatePanel variant="error" title="Active branch required"/>;
 const actor={businessId:session.businessId,branchId:session.branchId,staffId:session.staffId,clientId:session.clientId,role};
 return <Panel key={handoverKey(account.id,actor)} actor={actor} accountId={account.id} branch={branch.name} zone={branch.timezone} online={queue.online}/>;
}
function Panel({actor,accountId,branch,zone,online}:{actor:SalonActor;accountId:string;branch:string;zone:string;online:boolean}){
 const [poolId,setPoolId]=useState(""),[usable,setUsable]=useState(""),[damaged,setDamaged]=useState(""),[note,setNote]=useState(""),[confirmed,setConfirmed]=useState(false);
 const [pending,setPending]=useState<Command|null>(null),[ready,setReady]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[recoveryError,setRecoveryError]=useState<string|null>(null),[notice,setNotice]=useState<string|null>(null);
 const key=handoverKey(accountId,actor),endpoint="/v1/bar/containers/handovers",scope="?businessId="+encodeURIComponent(actor.businessId)+"&branchId="+encodeURIComponent(actor.branchId),locked=useRef(false),mounted=useRef(true);
 const source=useApiFetch<unknown>(online?endpoint+scope:null),stock=useApiFetch<unknown>(online?"/v1/bar/containers"+scope:null);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(()=>{try{setPending(decodeHandover(window.sessionStorage.getItem(key),key));setReady(true);}catch(e){setRecoveryError(e instanceof Error?e.message:"Handover recovery unavailable.");}},[key]);
 let data:ReturnType<typeof verifyHandovers>|null=null,pools:ReturnType<typeof verifyContainers>["pools"]|null=null,verifyError:string|null=null;
 try{if(online&&!source.loading&&!source.error&&source.data)data=verifyHandovers(source.data,actor);if(online&&!stock.loading&&!stock.error&&stock.data)pools=verifyContainers(stock.data,actor).pools;}catch(e){verifyError=e instanceof Error?e.message:"Count evidence unavailable.";}
 const shift=data?.activeShift,selected=pools?.find(p=>p.poolId===poolId),prior=data?.handovers.find(h=>h.staffShiftId===shift?.shiftId&&h.poolId===poolId);
 const u=parseCount(usable),d=parseCount(damaged);
 const counts=selected&&u!==null&&d!==null&&u+d<=1000000?{expectedUsable:selected.usable,expectedDamaged:selected.damaged,customerOutstanding:selected.outstanding,countedUsable:u,countedDamaged:d}:null;
 const result=counts?variance(counts):null,disabled=!online||!ready||!data||!pools||Boolean(recoveryError)||busy||Boolean(pending),allowed=!disabled&&!!shift&&!!selected&&!prior&&!!counts&&confirmed&&!!note.trim();
 const name=(id:string)=>pools?.find(p=>p.poolId===id)?.label??id.slice(0,8),date=(s:string)=>new Intl.DateTimeFormat("en-GH",{timeZone:zone,dateStyle:"medium",timeStyle:"short"}).format(new Date(s));
 const refresh=()=>{setConfirmed(false);source.refetch();stock.refetch();};
 async function send(c:Command){
  if(!online||!ready||recoveryError||locked.current)return;locked.current=true;setBusy(true);setError(null);setNotice(null);
  try{const client=getOfflineQueue(),current=()=>mounted.current&&salonActorMatches(actor,client.sessions.load());if(!current())throw Error("Workspace changed.");
   saveHandover(window.sessionStorage,key,c);setPending(c);
   const r=await client.authenticatedFetch(endpoint+scope,{method:"POST",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify(c)});if(!current())return;
   if(!r.ok){const b=await r.json().catch(()=>null) as {error?:string;message?:string}|null;if(!current())return;
    if([400,404,409].includes(r.status)&&["INVALID_SCOPE","INVALID_CONTAINER","BRANCH_NOT_FOUND","COUNT_CONFLICT","POOL_NOT_FOUND","SHIFT_UNAVAILABLE","COMMAND_CONFLICT"].includes(b?.error??"")){clearHandover(window.sessionStorage,key,c);setPending(null);setError(b?.message??"Handover rejected.");refresh();return;}
    throw Error("Handover confirmation unavailable. Retry the original request.");
   }
   const payload:unknown=await r.json();if(!current())return;const answer=confirmHandover(payload,c,actor);clearHandover(window.sessionStorage,key,c);setPending(null);setNotice(answer.replayed?"Previous handover confirmed.":"Physical handover recorded.");setUsable("");setDamaged("");setNote("");refresh();
  }catch(e){if(mounted.current)setError(e instanceof Error?e.message:"Handover unavailable.");}finally{locked.current=false;if(mounted.current)setBusy(false);}
 }
 function submit(e:FormEvent){e.preventDefault();if(!allowed||!shift||!counts)return;void send({...counts,poolId,staffShiftId:shift.shiftId,commandId:crypto.randomUUID(),note:note.trim(),physicalConfirmed:true});}
 return <section className={styles.shell}>
  <header className={styles.header}><div><p className={styles.eyebrow}>DRINKING SPOT · {branch}</p><h1>Container shift handover</h1><p className={styles.muted}>Record a physical count for each pool during your open shift. Variances are evidence for review, not automatic stock changes or shift closure.</p></div><div className={styles.actions}><Link href="/bar-tabs/containers">Bottles &amp; crates</Link><Button variant="outline" disabled={!online||busy} onClick={refresh}>Refresh</Button></div></header>
  {!online?<p className={styles.warning}>Offline — reconnect before counting.</p>:null}{error||recoveryError||verifyError?<p role="alert" className={styles.warning}>{error??recoveryError??verifyError}</p>:null}{notice?<p role="status" className={styles.success}>{notice}</p>:null}
  {pending?<div className={styles.panel}><strong>Unconfirmed handover</strong><p>Retry the original physical count, not a replacement.</p><Button variant="primary" disabled={!online||busy} onClick={()=>void send(pending)}>Retry same handover</Button></div>:null}
  {source.loading||stock.loading?<StatePanel variant="loading" title="Loading count evidence"/>:null}{source.error||stock.error?<StatePanel variant="error" title="Handover unavailable" text={source.error??stock.error??"Handover evidence unavailable."} actionLabel="Retry" onAction={refresh}/>:null}
  {data?<div className={styles.panel}><h2>Active shift</h2>{shift?<p>Opened {date(shift.openedAt)} · {data.handovers.filter(h=>h.staffShiftId===shift.shiftId).length} of {pools?.length??"unknown"} pools counted.</p>:<p>Open your staff shift in Operations before recording a handover.</p>}<Link href="/operations">Operations</Link></div>:null}
  <form className={styles.panel} onSubmit={submit}><h2>Physical count checkpoint</h2><fieldset disabled={disabled||!shift}><label>Container pool<select aria-label="Handover pool" required value={poolId} onChange={e=>{setPoolId(e.target.value);setUsable("");setDamaged("");setConfirmed(false);}}><option value="">Select pool</option>{pools?.map(p=><option key={p.poolId} value={p.poolId}>{p.label}</option>)}</select></label>
  {selected?<p>Expected usable {selected.usable} · Damaged {selected.damaged} · Held by customers {selected.outstanding}</p>:null}
  {prior?<p className={styles.warning}>This pool already has a recorded count for your shift.</p>:null}
  <div className={styles.fields}><label>Counted usable<input aria-label="Counted usable" inputMode="numeric" value={usable} onChange={e=>{setUsable(e.target.value);setConfirmed(false);}}/></label><label>Counted damaged<input aria-label="Counted damaged" inputMode="numeric" value={damaged} onChange={e=>{setDamaged(e.target.value);setConfirmed(false);}}/></label><label>Handover note<input aria-label="Handover note" maxLength={250} value={note} onChange={e=>{setNote(e.target.value);setConfirmed(false);}}/></label></div>
  {result?<p className={result.matched?styles.success:styles.warning}>Usable variance: {result.usableVariance} · Damaged variance: {result.damagedVariance} · Total variance: {result.totalVariance}{result.matched?" · Matched":" · Review required"}</p>:null}
  <label style={{display:"flex",alignItems:"center",gap:8}}><input type="checkbox" style={{width:20,minHeight:20}} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>I confirm these are the actual physically counted containers.</label><Button type="submit" variant="primary" disabled={!allowed}>Record handover</Button></fieldset></form>
  {data?<div className={styles.panel}><h2>Recorded checkpoints</h2>{data.hasMore?<p>Latest 200 checkpoints, active shift first.</p>:null}{data.handovers.map(h=><article className={styles.card} key={h.handoverId}><strong>{name(h.poolId)} · {h.matched?"Matched":"Review required"}</strong><p>{date(h.occurredAt)} · Shift {h.staffShiftId.slice(0,8)}</p><p>Usable {h.countedUsable}/{h.expectedUsable} · Damaged {h.countedDamaged}/{h.expectedDamaged} · Customer custody {h.customerOutstanding}</p><p>Usable variance {h.usableVariance} · Damaged variance {h.damagedVariance}</p><p>{h.note}</p></article>)}</div>:null}
 </section>;
}
