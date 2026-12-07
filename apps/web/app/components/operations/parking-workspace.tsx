"use client";
import {useEffect,useRef,useState,type FormEvent} from "react";
import qrcode from "qrcode-generator";
import {useWorkspace} from "../workspace/use-workspace";
import {useApiFetch} from "../../../lib/use-api-fetch";
import {getOfflineQueue} from "../../../lib/offline-sync";
import {Button} from "../ui/button";
import {StatePanel} from "../ui/state-panel";
import {salonActorMatches,type SalonActor} from "../../../lib/salon-workspace-model";
import {normalizeBay,parseParkingLookup,verifyParkingView,parkingRecoveryKey,decodeParkingCommand,saveParkingCommand,clearParkingCommand,confirmParkingCommand,type ParkingCommand,type ParkingView,type ParkingTicket} from "../../../lib/parking-workspace-model";
import styles from "./salon-workspace.module.css";
export function ParkingWorkspace(){
 const {session,account,role,businessContext,queue,contextBusy}=useWorkspace();
 if(!session||!account||contextBusy||businessContext?.business.id!==session.businessId)return <StatePanel variant="loading" title="Loading parking occupancy"/>;
 if(!["OWNER","ADMIN","MANAGER"].includes(role)||businessContext.business.businessType!=="CAR_PARK")return <StatePanel variant="error" title="Parking access required" text="Available to authorized car park managers."/>;
 const branch=businessContext.branches.find(b=>b.id===session.branchId&&b.active);
 if(!branch)return <StatePanel variant="error" title="Active branch required"/>;
 const actor={businessId:session.businessId,branchId:session.branchId,staffId:session.staffId,clientId:session.clientId,role};
 return <ParkingPanel key={parkingRecoveryKey(account.id,actor)} actor={actor} accountId={account.id} online={queue.online} branchName={branch.name} zone={branch.timezone}/>;
}
function ParkingPanel({actor,accountId,online,branchName,zone}:{actor:SalonActor;accountId:string;online:boolean;branchName:string;zone:string}){
 const [bayCode,setBayCode]=useState(""),[scan,setScan]=useState(""),[selectedId,setSelectedId]=useState(""),[exitReason,setExitReason]=useState(""),[showTicket,setShowTicket]=useState(false);
 const [pending,setPending]=useState<ParkingCommand|null>(null),[ready,setReady]=useState(false),[recoveryError,setRecoveryError]=useState<string|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[notice,setNotice]=useState<string|null>(null);
 const key=parkingRecoveryKey(accountId,actor),locked=useRef(false),mounted=useRef(true),endpoint="/v1/parking",scope="?businessId="+encodeURIComponent(actor.businessId)+"&branchId="+encodeURIComponent(actor.branchId);
 const source=useApiFetch<unknown>(online?endpoint+scope:null);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(()=>{try{setPending(decodeParkingCommand(window.sessionStorage.getItem(key),key));setReady(true);}catch(e){setRecoveryError(e instanceof Error?e.message:"Parking recovery unavailable.");}},[key]);
 let view:ParkingView|null=null,verificationError:string|null=null;
 try{if(online&&!source.loading&&!source.error&&source.data)view=verifyParkingView(source.data,actor);}catch(e){verificationError=e instanceof Error?e.message:"Parking evidence unavailable.";}
 const selected=view?.bays.find(b=>b.session?.sessionId===selectedId)?.session??null;
 const disabled=!online||!view||!ready||Boolean(recoveryError)||busy||Boolean(pending);
 const configure=["OWNER","ADMIN"].includes(actor.role);
 const time=(v:string)=>new Intl.DateTimeFormat("en-GH",{timeZone:zone,dateStyle:"medium",timeStyle:"short"}).format(new Date(v));
 async function send(command:ParkingCommand){
  if(!online||!ready||recoveryError||locked.current)return;
  locked.current=true;setBusy(true);setError(null);setNotice(null);
  try{
   const client=getOfflineQueue(),current=()=>mounted.current&&salonActorMatches(actor,client.sessions.load());
   if(!current())throw new Error("Workspace changed. Return to the original account.");
   saveParkingCommand(window.sessionStorage,key,command);setPending(command);
   const suffix=command.kind==="BAY"?"/bays":command.kind==="ENTRY"?"/sessions":"/sessions/"+encodeURIComponent(command.sessionId);
   const body=command.kind==="BAY"?{bayId:command.bayId,bayCode:command.bayCode}:command.kind==="ENTRY"?{bayId:command.bayId,sessionId:command.sessionId,commandId:command.commandId}:{commandId:command.commandId,expectedRevision:command.expectedRevision,reason:command.reason};
   const r=await client.authenticatedFetch(endpoint+suffix+scope,{method:command.kind==="EXIT"?"PATCH":"POST",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
   if(!current())return;
   if(!r.ok){
    const b=await r.json().catch(()=>null) as {error?:string;message?:string}|null;if(!current())return;
    if([400,404,409].includes(r.status)&&["INVALID_SCOPE","INVALID_PARKING","BRANCH_NOT_FOUND","PARKING_LIMIT","PARKING_CONFLICT","COMMAND_CONFLICT","BAY_NOT_FOUND","BAY_OCCUPIED","SESSION_NOT_FOUND","REVISION_CONFLICT"].includes(b?.error??"")){clearParkingCommand(window.sessionStorage,key,command);setPending(null);setError(b?.message??"Parking change rejected.");source.refetch();return;}
    throw new Error("Parking confirmation unavailable. Retry the original change.");
   }
   const payload:unknown=await r.json();if(!current())return;
   const result=confirmParkingCommand(payload,command,actor);clearParkingCommand(window.sessionStorage,key,command);setPending(null);
   setNotice(result.replayed?"Previous parking change confirmed.":command.kind==="BAY"?"Bay added.":command.kind==="ENTRY"?"Vehicle entry recorded.":"Vehicle exit recorded.");
   if(command.kind==="BAY")setBayCode("");
   if(result.session?.state==="OCCUPIED"){setSelectedId(result.session.sessionId);setShowTicket(true);}else{setSelectedId("");setShowTicket(false);}
   setExitReason("");setScan("");source.refetch();
  }catch(e){if(mounted.current)setError(e instanceof Error?e.message:"Parking confirmation unavailable.");}
  finally{locked.current=false;if(mounted.current)setBusy(false);}
 }
 function add(e:FormEvent){e.preventDefault();if(disabled||!configure)return;try{void send({kind:"BAY",bayId:crypto.randomUUID(),bayCode:normalizeBay(bayCode)});}catch(e){setError(e instanceof Error?e.message:"Invalid bay.");}}
 function lookup(e:FormEvent){e.preventDefault();if(disabled||!view)return;try{const id=parseParkingLookup(scan);if(!view.bays.some(b=>b.session?.sessionId===id))throw new Error("No occupied bay matches this ticket in the selected branch.");setSelectedId(id);setShowTicket(false);setExitReason("");setError(null);}catch(e){setError(e instanceof Error?e.message:"Invalid ticket.");}}
 function exit(e:FormEvent){e.preventDefault();if(disabled||!selected||!exitReason.trim()||exitReason.trim().length>250)return;void send({kind:"EXIT",sessionId:selected.sessionId,commandId:crypto.randomUUID(),expectedRevision:0,reason:exitReason.trim()});}
 return <section className={styles.shell}>
  <header className={styles.header}><div><p className={styles.eyebrow}>CAR PARK · {branchName}</p><h1>Parking occupancy</h1><p className={styles.muted}>Track numbered bays, entries and exits. Fees and payments are recorded separately.</p></div><Button variant="outline" disabled={!online||busy} onClick={source.refetch}>Refresh</Button></header>
  {!online?<p className={styles.warning} role="status">Offline — reconnect before admitting or releasing vehicles in the system.</p>:null}
  {error||recoveryError||verificationError?<p className={styles.warning} role="alert">{error??recoveryError??verificationError}</p>:null}
  {notice?<p className={styles.success} role="status">{notice}</p>:null}
  {pending?<div className={styles.panel}><strong>Unconfirmed parking change</strong><p>Retry the exact saved request, rather than recording a replacement.</p><Button variant="primary" disabled={!online||busy} onClick={()=>void send(pending)}>Retry same parking change</Button></div>:null}
  {online&&source.loading?<StatePanel variant="loading" title="Loading parking occupancy"/>:null}
  {online&&source.error?<StatePanel variant="error" title="Parking unavailable" text={source.error} actionLabel="Retry" onAction={source.refetch}/>:null}
  {view?<div className={styles.grid}>{[["Configured bays",view.capacity],["Occupied",view.occupied],["Available",view.available]].map(([label,value])=><article className={styles.card} key={label}><p className={styles.muted}>{label}</p><h2>{value}</h2></article>)}</div>:null}
  {configure?<form className={styles.panel} onSubmit={add}><h2>Add numbered bay</h2><div className={styles.fields}><label>Bay code<input aria-label="Bay code" required maxLength={24} placeholder="A-01" disabled={disabled} value={bayCode} onChange={e=>setBayCode(e.target.value)}/></label></div><Button variant="primary" type="submit" disabled={disabled}>Add bay</Button></form>:null}
  <form className={styles.panel} onSubmit={lookup}><h2>Find parking ticket</h2><label>Scan or enter ticket<input aria-label="Scan or enter ticket" disabled={disabled} value={scan} maxLength={80} onChange={e=>setScan(e.target.value)} placeholder="QR scanner or ticket ID"/></label><Button variant="outline" type="submit" disabled={disabled||!scan.trim()}>Find ticket</Button></form>
  {selected?<article className={styles.panel}><h2>Bay {selected.bayCode} · Occupied</h2><p>Entered {time(selected.enteredAt)}</p>
   <Button variant="outline" disabled={disabled} onClick={()=>setShowTicket(v=>!v)}>{showTicket?"Hide ticket":"Show ticket"}</Button>
   {showTicket?<ParkingQr ticket={selected}/>:null}
   <form onSubmit={exit}><fieldset disabled={disabled}><label>Exit note<input aria-label="Exit note" required maxLength={250} value={exitReason} onChange={e=>setExitReason(e.target.value)} placeholder="Vehicle left"/></label><p className={styles.muted}>Record exit only after the vehicle has actually left. This does not confirm payment.</p><Button variant="primary" type="submit" disabled={disabled||!exitReason.trim()}>Record exit</Button></fieldset></form>
  </article>:null}
  {view?<div className={styles.panel}><h2>Parking bays</h2>{view.bays.length===0?<p className={styles.muted}>No configured bays.</p>:null}<div className={styles.grid}>{view.bays.map(b=><article className={styles.card} key={b.bayId}><div className={styles.header}><h2>{b.bayCode}</h2><span className={styles.badge}>{b.session?"Occupied":"Available"}</span></div>{b.session?<><p className={styles.muted}>Entered {time(b.session.enteredAt)}</p><Button variant="outline" disabled={disabled} onClick={()=>{setSelectedId(b.session!.sessionId);setExitReason("");setShowTicket(true);}}>View ticket</Button></>:<Button variant="primary" disabled={disabled} onClick={()=>void send({kind:"ENTRY",bayId:b.bayId,sessionId:crypto.randomUUID(),commandId:crypto.randomUUID()})}>Record entry</Button>}</article>)}</div></div>:null}
  {view?<div className={styles.panel}><h2>Recent exits</h2>{view.hasOlderExited?<p className={styles.muted}>Latest 50 exits shown.</p>:null}{view.recentExited.length===0?<p className={styles.muted}>No recorded exits.</p>:null}<div className={styles.grid}>{view.recentExited.map(p=><article className={styles.card} key={p.sessionId}><strong>{p.bayCode}</strong><p>{time(p.exitedAt!)}</p><p className={styles.muted}>{p.exitReason}</p></article>)}</div></div>:null}
 </section>;
}
function ParkingQr({ticket}:{ticket:ParkingTicket}){
 const [message,setMessage]=useState("");
 const qr=qrcode(0,"M");qr.addData(ticket.ticket,"Byte");qr.make();const count=qr.getModuleCount(),parts:string[]=[];
 for(let y=0;y<count;y++)for(let x=0;x<count;x++)if(qr.isDark(y,x))parts.push("M"+(x+4)+" "+(y+4)+"h1v1h-1z");
 return <div className={styles.panel}><svg role="img" aria-label="Parking ticket QR code" viewBox={"0 0 "+(count+8)+" "+(count+8)} width={200} height={200} shapeRendering="crispEdges" style={{maxWidth:"100%",background:"#fff"}}><rect width={count+8} height={count+8} fill="white"/><path d={parts.join("")} fill="black"/></svg><p style={{overflowWrap:"anywhere"}}>{ticket.ticket}</p><Button variant="outline" onClick={async()=>{try{await navigator.clipboard.writeText(ticket.ticket);setMessage("Ticket copied.");}catch{setMessage("Copy the displayed ticket manually.");}}}>Copy ticket</Button>{message?<p role="status">{message}</p>:null}<p className={styles.muted}>Opaque ticket code only. No vehicle plate or customer details.</p></div>;
}
