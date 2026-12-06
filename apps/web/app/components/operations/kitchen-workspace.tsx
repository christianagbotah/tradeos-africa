"use client";

import {useEffect,useRef,useState,type FormEvent} from "react";
import type {KitchenAction,KitchenStation,KitchenTicket} from "@tradeos/contracts";
import {useWorkspace} from "../workspace/use-workspace";
import {useApiFetch} from "../../../lib/use-api-fetch";
import {getOfflineQueue} from "../../../lib/offline-sync";
import {readApiErrorMessage} from "../../../lib/auth-fetch";
import {Button} from "../ui/button";
import {StatePanel} from "../ui/state-panel";
import {KITCHEN_STATIONS,NEXT_PREPARATION_ACTION,preparationDraft,confirmPreparationResponse,matchesKitchenActor,kitchenRecoveryKey,decodeKitchenRecovery,persistKitchenRecovery,clearKitchenRecovery,kitchenPickupAnnouncement,type KitchenDraftLine,type KitchenPendingRequest,type KitchenActorScope} from "../../../lib/kitchen-workspace-model";
import styles from "./kitchen-workspace.module.css";

type PendingRequest=KitchenPendingRequest;
type TicketList={tickets:KitchenTicket[];hasMore:boolean};
const blank=(id:string):KitchenDraftLine=>({id,name:"",quantity:"1",station:"KITCHEN",modifiers:"",allergyNote:""});
const labels:Record<KitchenAction,string>={ACCEPT:"Accept",START:"Start preparing",READY:"Mark ready",SERVE:"Mark served",CLOSE:"Close ticket",CANCEL:"Cancel ticket"};
export function KitchenWorkspace(){
  const {session,role,account,queue}=useWorkspace();
  if(!session||!account)return <StatePanel variant="loading" title="Loading restaurant workspace"/>;
  if(!["OWNER","ADMIN","MANAGER"].includes(role))return <StatePanel variant="error" title="Manager access required" text="Ask your business administrator for preparation workspace access."/>;
  const identity=[account.id,session.businessId,session.branchId,session.staffId,session.clientId,role].join(":");
  return <KitchenBoard key={identity} accountId={account.id} actor={{businessId:session.businessId,branchId:session.branchId,staffId:session.staffId,clientId:session.clientId,role}} online={queue.online}/>;
}
function KitchenBoard({accountId,actor,online}:{accountId:string;actor:KitchenActorScope;online:boolean}){
  const {businessId,branchId}=actor;
  const scope="?businessId="+encodeURIComponent(businessId)+"&branchId="+encodeURIComponent(branchId);
  const endpoint="/v1/kitchen/tickets";
  const [history,setHistory]=useState(false),[station,setStation]=useState<KitchenStation|"ALL">("ALL");
  const [creating,setCreating]=useState(false),[order,setOrder]=useState(""),[pickup,setPickup]=useState("");
  const [lines,setLines]=useState<KitchenDraftLine[]>([blank("line-1")]);const nextId=useRef(2);
  const [pending,setPending]=useState<PendingRequest|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[notice,setNotice]=useState<string|null>(null);
  const locked=useRef(false),mounted=useRef(true);
  const [announcing,setAnnouncing]=useState(false),[speechAvailable,setSpeechAvailable]=useState(false);
  const speechRef=useRef<SpeechSynthesisUtterance|null>(null);
  const speechTimeout=useRef<number|null>(null);
  const announcementLock=useRef(false);
  const recoveryKey=kitchenRecoveryKey(accountId,actor);
  const [recoveryReady,setRecoveryReady]=useState(false);
  const [recoveryError,setRecoveryError]=useState<string|null>(null);
  const {data,loading,error:readError,refetch}=useApiFetch<TicketList>(endpoint+scope+(history?"&includeClosed=true":""));
  useEffect(()=>{
    mounted.current=true;
    const synth=window.speechSynthesis;
    const update=()=>setSpeechAvailable(Boolean(synth?.getVoices().some(voice=>voice.localService&&/^en(?:-|$)/i.test(voice.lang))));
    if(synth&&typeof SpeechSynthesisUtterance!=="undefined"){update();synth.addEventListener("voiceschanged",update);}
    return()=>{mounted.current=false;if(speechTimeout.current!==null)window.clearTimeout(speechTimeout.current);speechTimeout.current=null;synth?.removeEventListener("voiceschanged",update);if(speechRef.current){speechRef.current=null;synth?.cancel();}};
  },[]);
  useEffect(()=>{
    try{
      const restored=decodeKitchenRecovery(window.sessionStorage.getItem(recoveryKey),recoveryKey,actor);
      setPending(restored);setRecoveryError(null);setRecoveryReady(true);
    }catch(err){setRecoveryError(err instanceof Error?err.message:"Preparation recovery is unavailable.");}
    // The board is keyed by account, business, branch, staff, device and role.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[recoveryKey]);
  useEffect(()=>{if(!online||busy||pending)return;const timer=window.setInterval(refetch,15000);return()=>window.clearInterval(timer);},[online,busy,pending,refetch]);
  const disabled=!recoveryReady||Boolean(recoveryError)||!online||busy||announcing||Boolean(pending)||loading||Boolean(readError);
  async function send(request:PendingRequest){
    if(locked.current||!online||!recoveryReady||recoveryError)return;
    locked.current=true;setBusy(true);setError(null);setNotice(null);
    try{
      const client=getOfflineQueue();
      if(!matchesKitchenActor(actor,client.sessions.load()))throw new Error("Workspace changed. Review the original request under its original account.");
      persistKitchenRecovery(window.sessionStorage,recoveryKey,actor,request);
      setPending(request);
      const result=await client.authenticatedFetch(request.path,{method:request.method,cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify(request.body)});
      if(!mounted.current||!matchesKitchenActor(actor,client.sessions.load()))return;
      if(!result.ok){
        const message=await readApiErrorMessage(result);
        if(!mounted.current||!matchesKitchenActor(actor,client.sessions.load()))return;
        if([400,404,409,422].includes(result.status)){clearKitchenRecovery(window.sessionStorage,recoveryKey,request);setPending(null);refetch();setError(message);return;}
        throw new Error(message);
      }
      const payload:unknown=await result.json();
      if(!mounted.current||!matchesKitchenActor(actor,client.sessions.load()))return;
      const response=confirmPreparationResponse(request,payload,actor);
      clearKitchenRecovery(window.sessionStorage,recoveryKey,request);
      setPending(null);setNotice(response.pickupBecameReady?"All stations ready for pickup.":response.replayed?"Previous preparation change confirmed.":"Preparation updated.");
      if(request.method==="POST"){setCreating(false);setOrder("");setPickup("");setLines([blank("line-1")]);nextId.current=2;}
      refetch();
    }catch(err){
      if(mounted.current)setError((err instanceof Error?err.message:"Connection interrupted.")+" Review the current ticket or retry the same request.");
    }finally{locked.current=false;if(mounted.current)setBusy(false);}
  }
  async function announce(ticket:KitchenTicket){
    if(disabled||announcementLock.current||!speechAvailable)return;
    announcementLock.current=true;setAnnouncing(true);setError(null);
    try{
      const client=getOfflineQueue();
      const currentActor=()=>mounted.current&&matchesKitchenActor(actor,client.sessions.load());
      if(!currentActor())return;
      const result=await client.authenticatedFetch(endpoint+scope,{method:"GET",cache:"no-store"});
      if(!result.ok)throw new Error("Could not verify pickup readiness.");
      const fresh:unknown=await result.json();
      if(!currentActor())return;
      const list=(fresh as TicketList|null)?.tickets;
      const matching=Array.isArray(list)?list.find(row=>row?.id===ticket.id):null;
      const message=kitchenPickupAnnouncement(ticket,matching,actor);
      if(!message)throw new Error("Pickup changed or the code is unsuitable for public announcement. Refresh and check the ticket.");
      const synth=window.speechSynthesis;
      const voices=synth?.getVoices().filter(voice=>voice.localService&&/^en(?:-|$)/i.test(voice.lang))??[];
      const voice=voices.find(v=>v.lang.toLowerCase()==="en-gh")??voices[0];
      if(!voice||typeof SpeechSynthesisUtterance==="undefined")throw new Error("No local English announcement voice. Call the pickup code manually.");
      // Never send a ticket to a network speech service or overlap announcements.
      if(synth.speaking||synth.pending)throw new Error("Audio is busy. Try the pickup announcement again.");
      const utterance=new SpeechSynthesisUtterance(message);
      utterance.voice=voice;utterance.lang=voice.lang;
      speechRef.current=utterance;
      const finish=(failed:boolean)=>{
        if(speechRef.current!==utterance)return;
        speechRef.current=null;announcementLock.current=false;
        if(speechTimeout.current!==null)window.clearTimeout(speechTimeout.current);speechTimeout.current=null;
        if(currentActor()){setAnnouncing(false);if(failed)setError("Announcement could not play. Call the pickup code manually.");}
      };
      utterance.onend=()=>finish(false);
      utterance.onerror=()=>finish(true);
      speechTimeout.current=window.setTimeout(()=>{if(speechRef.current===utterance){finish(true);synth.cancel();}},30000);
      synth.speak(utterance);
    }catch(err){
      if(speechTimeout.current!==null)window.clearTimeout(speechTimeout.current);speechTimeout.current=null;
      speechRef.current=null;
      if(mounted.current)setError(err instanceof Error?err.message:"Announcement unavailable.");
      refetch();
    }finally{
      if(!speechRef.current){announcementLock.current=false;if(mounted.current)setAnnouncing(false);}
    }
  }
  function create(event:FormEvent){
    event.preventDefault();if(disabled)return;
    try{const body=preparationDraft(order,pickup,lines);void send({path:endpoint+scope,method:"POST",body});}
    catch(err){setError(err instanceof Error?err.message:"Invalid preparation details.");}
  }
  function transition(ticket:KitchenTicket,action:KitchenAction,selected?:KitchenStation,reason?:string){
    if(disabled)return;
    void send({path:endpoint+"/"+encodeURIComponent(ticket.id)+scope,method:"PATCH",ticketId:ticket.id,body:{commandId:crypto.randomUUID(),expectedRevision:ticket.revision,action,...(selected?{station:selected}:{}),...(reason?{reason}:{})}});
  }
  function edit(id:string,patch:Partial<KitchenDraftLine>){setLines(old=>old.map(line=>line.id===id?{...line,...patch}:line));}
  const tickets=(data?.tickets??[]).filter(ticket=>ticket.businessId===businessId&&ticket.branchId===branchId&&(station==="ALL"||ticket.stations[station]!==undefined));
  return <section className={styles.shell}>
    <header className={styles.header}><div><h1>Kitchen & bar</h1><p>Preparation tickets · current branch</p></div><div className={styles.actions}>
      <Button variant="outline" disabled={busy} onClick={refetch}>Refresh</Button>
      <Button variant="primary" disabled={disabled} onClick={()=>setCreating(value=>!value)}>{creating?"Hide form":"New ticket"}</Button>
    </div></header>
    <p className={styles.note}>Preparation only. This workspace does not record sales, payments or stock movements.</p>
    <p className={styles.note}>{speechAvailable?"Optional pickup announcements use a local voice and the pickup code only. Use a non-personal code, not a customer name.":"Local voice unavailable; call pickup codes manually."}</p>
    {!online?<p role="status" className={styles.note}>Offline — reconnect to verify and change preparation tickets.</p>:null}
    {recoveryError?<p role="alert" className={styles.error}>{recoveryError} Reload this tab or contact support; no new preparation changes will be sent.</p>:null}
    {error?<p role="alert" className={styles.error}>{error}</p>:null}
    {notice?<p role="status" className={styles.note}>{notice}</p>:null}
    {pending?<div className={styles.panel}><strong>Unconfirmed request</strong><p>Retry the original request, not a new preparation action. This tab retains the request across reloads until confirmation.</p><Button variant="primary" disabled={!online||busy} onClick={()=>void send(pending)}>Retry same request</Button></div>:null}
    {creating?<form className={styles.panel} onSubmit={create}>
      <h2>Create preparation ticket</h2>
      <fieldset disabled={disabled}><div className={styles.fields}>
        <label>Order reference<input value={order} required maxLength={128} onChange={e=>setOrder(e.target.value)}/></label>
        <label>Pickup number<input value={pickup} required maxLength={40} onChange={e=>setPickup(e.target.value)}/></label>
      </div>
      {lines.map((line,index)=><div className={styles.line} key={line.id}><strong>Item {index+1}</strong><div className={styles.fields}>
        <label>Item name<input value={line.name} required maxLength={160} onChange={e=>edit(line.id,{name:e.target.value})}/></label>
        <label>Quantity<input type="number" min="1" max="1000" step="1" required value={line.quantity} onChange={e=>edit(line.id,{quantity:e.target.value})}/></label>
        <label>Preparation station<select aria-label="Preparation station" value={line.station} onChange={e=>edit(line.id,{station:e.target.value as KitchenStation})}>{KITCHEN_STATIONS.map(s=><option key={s}>{s}</option>)}</select></label>
        <label>Modifiers (comma-separated)<input value={line.modifiers} onChange={e=>edit(line.id,{modifiers:e.target.value})}/></label>
        <label>Allergy note<input maxLength={500} value={line.allergyNote} onChange={e=>edit(line.id,{allergyNote:e.target.value})}/></label>
      </div><Button size="sm" variant="ghost" disabled={lines.length<=1||disabled} onClick={()=>setLines(old=>old.filter(x=>x.id!==line.id))}>Remove item</Button></div>)}
      <div className={styles.actions}><Button variant="outline" disabled={disabled||lines.length>=100} onClick={()=>{const id="line-"+nextId.current++;setLines(old=>[...old,blank(id)]);}}>Add item</Button><Button type="submit" variant="primary" disabled={disabled}>Create ticket</Button></div></fieldset>
    </form>:null}
    <div className={styles.filters}><label>Station<select aria-label="Station" value={station} onChange={e=>setStation(e.target.value as KitchenStation|"ALL")}><option value="ALL">All stations</option>{KITCHEN_STATIONS.map(s=><option key={s}>{s}</option>)}</select></label><label className={styles.check}><input type="checkbox" checked={history} onChange={e=>setHistory(e.target.checked)}/> Include closed tickets</label></div>
    {readError?<StatePanel variant="error" title="Could not verify preparation queue" text={readError} actionLabel="Retry" onAction={refetch}/>:loading&&!data?<StatePanel variant="loading" title="Loading tickets"/>:!tickets.length?<StatePanel variant="empty" title="No matching tickets" text="Create a preparation ticket to begin."/>:null}
    {data?.hasMore?<p role="status" className={styles.note}>Latest 100 tickets shown. Additional records exist; the queue is not a complete history.</p>:null}
    <div className={styles.grid}>{!readError?tickets.map(ticket=><TicketCard key={ticket.id} ticket={ticket} station={station} disabled={disabled} transition={transition} announce={announce} speechAvailable={speechAvailable}/>):null}</div>
  </section>;
}
function TicketCard({ticket,station,disabled,transition,announce,speechAvailable}:{ticket:KitchenTicket;station:KitchenStation|"ALL";disabled:boolean;transition:(ticket:KitchenTicket,action:KitchenAction,station?:KitchenStation,reason?:string)=>void;announce:(ticket:KitchenTicket)=>Promise<void>;speechAvailable:boolean}){
  const [cancelOpen,setCancelOpen]=useState(false),[reason,setReason]=useState("");
  const terminal=ticket.state==="CLOSED"||ticket.state==="CANCELLED";
  return <article className={styles.ticket}><header className={styles.header}><div><h2>{ticket.pickupNumber}</h2><p>{ticket.orderReference}</p></div><strong className={styles.status}>{ticket.state}</strong></header>
    {KITCHEN_STATIONS.filter(s=>(station==="ALL"||station===s)&&ticket.stations[s]!==undefined).map(s=>{
      const state=ticket.stations[s]!,action=NEXT_PREPARATION_ACTION[state];
      return <section className={styles.line} key={s}><div className={styles.header}><strong>{s}</strong><span>{state}</span></div>
        {ticket.lines.filter(l=>l.station===s).map(line=><div key={line.id}><strong>{line.quantity} × {line.name}</strong>{line.modifiers.length?<p>{line.modifiers.join(", ")}</p>:null}{line.allergyNote?<p className={styles.error}>Allergy: {line.allergyNote}</p>:null}</div>)}
        {!terminal&&action?<Button variant={action==="READY"?"positive":"primary"} block disabled={disabled} onClick={()=>transition(ticket,action,s)}>{labels[action]}</Button>:null}
      </section>;
    })}
    {!terminal?<div className={styles.actions}>
      {ticket.state==="READY"&&speechAvailable&&kitchenPickupAnnouncement(ticket,ticket,ticket)?<Button variant="outline" disabled={disabled} onClick={()=>void announce(ticket)}>Announce pickup</Button>:null}
      {ticket.state==="SERVED"?<Button variant="positive" disabled={disabled} onClick={()=>transition(ticket,"CLOSE")}>Close ticket</Button>:null}
      {!Object.values(ticket.stations).includes("SERVED")?<Button variant="outline" disabled={disabled} onClick={()=>setCancelOpen(value=>!value)}>Cancel ticket</Button>:null}
    </div>:null}
    {cancelOpen&&!terminal?<div className={styles.fields}><label>Cancellation reason<input value={reason} maxLength={500} onChange={e=>setReason(e.target.value)}/></label><Button variant="danger" disabled={disabled||!reason.trim()} onClick={()=>transition(ticket,"CANCEL",undefined,reason)}>Confirm cancellation</Button></div>:null}
  </article>;
}
