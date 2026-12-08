"use client";
import {useEffect,useRef,useState,type FormEvent} from "react";
import Link from "next/link";
import type {SalonBooking,SalonBookingAction,StaffDirectoryItem} from "@tradeos/contracts";
import {useWorkspace} from "../workspace/use-workspace";
import {useApiFetch} from "../../../lib/use-api-fetch";
import {getOfflineQueue} from "../../../lib/offline-sync";
import {Button} from "../ui/button";
import {StatePanel} from "../ui/state-panel";
import {salonActorMatches,salonLocalDate,salonNextDate,salonDayRange,salonDraft,salonRecoveryKey,decodeSalonRecovery,saveSalonRecovery,clearSalonRecovery,confirmSalonResponse,type SalonActor,type SalonRequest} from "../../../lib/salon-workspace-model";
import styles from "./salon-workspace.module.css";

const statusLabels={BOOKED:"Booked",IN_SERVICE:"In service",COMPLETED:"Completed",CANCELLED:"Cancelled",NO_SHOW:"No-show"};
type CalendarResponse={bookings:SalonBooking[];hasMore:boolean};
const roles=["OWNER","ADMIN","MANAGER"];
export function SalonWorkspace(){
 const {session,account,role,businessContext,queue,contextBusy}=useWorkspace();
 if(!session||!account||contextBusy||businessContext?.business.id!==session.businessId)return <StatePanel variant="loading" title="Loading salon workspace"/>;
 if(!roles.includes(role)||businessContext.business.businessType!=="SALON_BARBER")return <StatePanel variant="error" title="Salon access required" text="Appointments are available to owners, administrators and managers of salon or barber businesses."/>;
 const branch=businessContext.branches.find(b=>b.id===session.branchId&&b.active);
 if(!branch)return <StatePanel variant="error" title="Active branch required"/>;
 const actor={businessId:session.businessId,branchId:session.branchId,staffId:session.staffId,clientId:session.clientId,role};
 return <SalonCalendar key={salonRecoveryKey(account.id,actor)+":"+branch.timezone} actor={actor} accountId={account.id} online={queue.online} zone={branch.timezone} branchName={branch.name}/>;
}
function SalonCalendar({actor,accountId,online,zone,branchName}:{actor:SalonActor;accountId:string;online:boolean;zone:string;branchName:string}){
 const [date,setDate]=useState(()=>salonLocalDate(zone));
 const [creating,setCreating]=useState(false),[staffId,setStaffId]=useState(""),[chair,setChair]=useState(""),[service,setService]=useState(""),[start,setStart]=useState("09:00"),[duration,setDuration]=useState("30");
 const [pending,setPending]=useState<SalonRequest|null>(null),[recoveryReady,setRecoveryReady]=useState(false),[recoveryError,setRecoveryError]=useState<string|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[notice,setNotice]=useState<string|null>(null);
 const [staffFilter,setStaffFilter]=useState("");
 const locked=useRef(false),mounted=useRef(true),key=salonRecoveryKey(accountId,actor);
 const scope="?businessId="+encodeURIComponent(actor.businessId)+"&branchId="+encodeURIComponent(actor.branchId);
 let range:ReturnType<typeof salonDayRange>|null=null;try{range=salonDayRange(date,zone);}catch{/* show an explicit unavailable date */}
 const endpoint="/v1/salon/bookings";
 const calendar=useApiFetch<CalendarResponse>(online&&range?endpoint+scope+"&"+new URLSearchParams(range):null);
 const directory=useApiFetch<{staff:StaffDirectoryItem[]}>(online?"/v1/staff?businessId="+encodeURIComponent(actor.businessId):null);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(()=>{try{setPending(decodeSalonRecovery(window.sessionStorage.getItem(key),key));setRecoveryReady(true);setRecoveryError(null);}catch(e){setRecoveryError(e instanceof Error?e.message:"Appointment recovery unavailable.");}},[key]);
 const staff=(Array.isArray(directory.data?.staff)?directory.data.staff:[]).filter(s=>s.businessId===actor.businessId);
 const activeStaff=staff.filter(s=>s.active);
 const names=new Map(staff.map(s=>[s.id,s.displayName]));
 const readReady=Boolean(online&&range&&!calendar.loading&&!calendar.error&&calendar.data&&Array.isArray(calendar.data.bookings));
 const disabled=!recoveryReady||Boolean(recoveryError)||!online||busy||Boolean(pending)||!readReady;
 const canCreate=!disabled&&!directory.loading&&!directory.error&&activeStaff.length>0;
 const bookings=readReady?(calendar.data?.bookings??[]).filter(b=>b.businessId===actor.businessId&&b.branchId===actor.branchId&&(!staffFilter||b.staffId===staffFilter)):[];
 const fmt=(iso:string)=>new Intl.DateTimeFormat("en-GH",{timeZone:zone,hour:"2-digit",minute:"2-digit",hour12:false}).format(new Date(iso));
 function moveDate(next:string){if(busy||pending)return;try{salonNextDate(next,0);setDate(next);setNotice(null);setError(null);}catch{setError("Choose a valid date.");}}
 async function send(request:SalonRequest){
  if(!online||locked.current||!recoveryReady||recoveryError)return;
  locked.current=true;setBusy(true);setError(null);setNotice(null);
  try{
   const client=getOfflineQueue(),current=()=>mounted.current&&salonActorMatches(actor,client.sessions.load());
   if(!current())throw new Error("Workspace changed. Return to the original account to review this request.");
   saveSalonRecovery(window.sessionStorage,key,request);setPending(request);
   const path=endpoint+(request.method==="PATCH"?"/"+encodeURIComponent(request.bookingId):"")+scope;
   const result=await client.authenticatedFetch(path,{method:request.method,cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify(request.body)});
   if(!current())return;
   if(!result.ok){
    const response=await result.json().catch(()=>null) as {error?:string;message?:string}|null;
    if(!current())return;
    const definitive=[400,404,409].includes(result.status)&&["INVALID_BOOKING","INVALID_SCOPE","STAFF_UNAVAILABLE","BOOKING_ID_CONFLICT","APPOINTMENT_OVERLAP","BOOKING_NOT_FOUND","REVISION_CONFLICT","COMMAND_CONFLICT","INVALID_TRANSITION","SCOPE_MISMATCH","BRANCH_NOT_FOUND"].includes(response?.error??"");
    if(definitive){clearSalonRecovery(window.sessionStorage,key,request);setPending(null);calendar.refetch();setError(response?.message??"Appointment rejected. Check the calendar.");return;}
    throw new Error("Appointment confirmation unavailable. Retry the original request.");
   }
   const payload:unknown=await result.json();if(!current())return;
   const confirmed=confirmSalonResponse(request,payload,actor);
   clearSalonRecovery(window.sessionStorage,key,request);setPending(null);
   setNotice(confirmed.replayed?"Previous appointment change confirmed.":request.method==="POST"?"Appointment booked.":"Appointment updated.");
   if(request.method==="POST"){setCreating(false);setChair("");setService("");}
   calendar.refetch();
  }catch(e){if(mounted.current)setError(e instanceof Error?e.message:"Connection interrupted. Retry the original request.");}
  finally{locked.current=false;if(mounted.current)setBusy(false);}
 }
 function create(e:FormEvent){e.preventDefault();if(!canCreate)return;try{void send({method:"POST",body:salonDraft({bookingId:crypto.randomUUID(),staffId,chairCode:chair,serviceLabel:service,date,start,duration:Number(duration),zone})});}catch(e){setError(e instanceof Error?e.message:"Check appointment details.");}}
 function transition(b:SalonBooking,action:SalonBookingAction,reason?:string){if(disabled)return;void send({method:"PATCH",bookingId:b.bookingId,body:{commandId:crypto.randomUUID(),expectedRevision:b.revision,action,...(reason?{reason:reason.trim()}: {})}});}
 return <section className={styles.shell}>
  <header className={styles.header}><div><p className={styles.eyebrow}>SALON & BARBER · {branchName}</p><h1>Appointments</h1><p className={styles.muted}>Manage chairs, stylists and daily service times.</p></div><div className={styles.actions}>{["OWNER","ADMIN"].includes(actor.role)?<Link href="/salon/earnings">Staff earnings</Link>:null}<Button variant="outline" disabled={busy||!online} onClick={()=>{calendar.refetch();directory.refetch();}}>Refresh</Button><Button variant="primary" disabled={!canCreate} onClick={()=>setCreating(v=>!v)}>{creating?"Hide form":"New appointment"}</Button></div></header>
  <div className={styles.toolbar}><div className={styles.actions}><Button variant="outline" disabled={busy||Boolean(pending)} onClick={()=>moveDate(salonNextDate(date,-1))} aria-label="Previous day">‹</Button><label>Calendar date<input type="date" value={date} disabled={busy||Boolean(pending)} onChange={e=>moveDate(e.target.value)}/></label><Button variant="outline" disabled={busy||Boolean(pending)} onClick={()=>moveDate(salonNextDate(date,1))} aria-label="Next day">›</Button><Button variant="ghost" disabled={busy||Boolean(pending)} onClick={()=>moveDate(salonLocalDate(zone))}>Today</Button></div><label>Staff filter<select aria-label="Staff filter" value={staffFilter} onChange={e=>setStaffFilter(e.target.value)}><option value="">All staff</option>{staff.map(s=><option key={s.id} value={s.id}>{s.displayName}</option>)}</select></label></div>
  <p className={styles.muted}>Branch time: {zone}. Booking does not record a sale, collect payment or calculate commissions.</p>
  {!online?<p role="status" className={styles.warning}>Offline — reconnect to see the verified calendar and change bookings.</p>:null}
  {recoveryError?<p role="alert" className={styles.warning}>{recoveryError}</p>:null}
  {error?<p role="alert" className={styles.warning}>{error}</p>:null}
  {notice?<p role="status" className={styles.success}>{notice}</p>:null}
  {pending?<div className={styles.panel}><strong>Unconfirmed appointment request</strong><p className={styles.muted}>Retry the exact request. Do not create a replacement appointment. This tab retains the request across reloads.</p><Button variant="primary" disabled={!online||busy} onClick={()=>void send(pending)}>Retry same appointment request</Button></div>:null}
  {directory.error?<p role="status" className={styles.warning}>Staff directory unavailable. Existing appointments can still be reviewed.</p>:null}
  {online&&!directory.loading&&!directory.error&&directory.data&&activeStaff.length===0?<p className={styles.muted}>Add active staff in <Link href="/settings?section=team">Team & access</Link> to create appointments.</p>:null}
  {creating?<form className={styles.panel} onSubmit={create}><h2>New appointment</h2><fieldset disabled={!canCreate}><div className={styles.fields}>
   <label>Assigned staff<select aria-label="Assigned staff" required value={staffId} onChange={e=>setStaffId(e.target.value)}><option value="">Select staff</option>{activeStaff.map(s=><option key={s.id} value={s.id}>{s.displayName}</option>)}</select></label>
   <label>Chair code<input required maxLength={32} placeholder="CHAIR-1" value={chair} onChange={e=>setChair(e.target.value)}/></label>
   <label>Service<input required maxLength={160} placeholder="Haircut, braids…" value={service} onChange={e=>setService(e.target.value)}/></label>
   <label>Start time<input type="time" required value={start} onChange={e=>setStart(e.target.value)}/></label>
   <label>Duration (minutes)<input type="number" required min={5} max={720} step={1} value={duration} onChange={e=>setDuration(e.target.value)}/></label>
  </div><p className={styles.muted}>For privacy, enter the service only, not a customer name or phone number.</p><Button variant="primary" type="submit">Book appointment</Button></fieldset></form>:null}
  {!range?<StatePanel variant="error" title="Calendar date unavailable" text="Choose another date."/>:online&&calendar.error?<StatePanel variant="error" title="Calendar unavailable" text={calendar.error} actionLabel="Retry" onAction={calendar.refetch}/>:online&&calendar.loading?<StatePanel variant="loading" title="Loading appointments"/>:readReady&&bookings.length===0?<StatePanel variant="empty" title="No appointments" text="No matching appointments for this day."/>:null}
  {readReady&&calendar.data?.hasMore?<p role="status" className={styles.warning}>First 500 appointments shown; this calendar is not complete.</p>:null}
  <div className={styles.grid}>{bookings.map(b=><BookingCard key={b.bookingId} booking={b} staffName={names.get(b.staffId)??"Staff unavailable"} time={fmt(b.startsAt)+" – "+fmt(b.endsAt)} dateNote={salonLocalDate(zone,Date.parse(b.startsAt))!==date?salonLocalDate(zone,Date.parse(b.startsAt)):undefined} disabled={disabled} transition={transition}/>)}</div>
 </section>;
}
function BookingCard({booking:b,staffName,time,dateNote,disabled,transition}:{booking:SalonBooking;staffName:string;time:string;dateNote?:string|undefined;disabled:boolean;transition:(b:SalonBooking,a:SalonBookingAction,r?:string)=>void}){
 const [action,setAction]=useState<"CANCEL"|"NO_SHOW"|null>(null),[reason,setReason]=useState("");
 return <article className={styles.card}><div className={styles.header}><div><p className={styles.time}>{time}</p>{dateNote?<small>{dateNote}</small>:null}<h2>{b.serviceLabel}</h2></div><span className={styles.badge} data-state={b.state}>{statusLabels[b.state]}</span></div>
 <p className={styles.muted}>{staffName} · {b.chairCode}</p>
 <div className={styles.actions}>{b.state==="BOOKED"?<><Button variant="primary" disabled={disabled} onClick={()=>transition(b,"START")}>Start service</Button><Button variant="outline" disabled={disabled} onClick={()=>setAction("CANCEL")}>Cancel</Button><Button variant="ghost" disabled={disabled} onClick={()=>setAction("NO_SHOW")}>No-show</Button></>:b.state==="IN_SERVICE"?<Button variant="positive" disabled={disabled} onClick={()=>transition(b,"COMPLETE")}>Complete service</Button>:null}</div>
 {action&&b.state==="BOOKED"?<div className={styles.fields}><label>Reason<input maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label><div className={styles.actions}><Button variant="danger" disabled={disabled||!reason.trim()} onClick={()=>transition(b,action,reason)}>Confirm {action==="CANCEL"?"cancellation":"no-show"}</Button><Button variant="ghost" onClick={()=>{setAction(null);setReason("");}}>Back</Button></div></div>:null}
 </article>;
}
