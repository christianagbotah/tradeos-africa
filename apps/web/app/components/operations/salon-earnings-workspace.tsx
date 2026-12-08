"use client";
import {useEffect,useRef,useState,type FormEvent} from "react";
import Link from "next/link";
import type {SalonBooking,StaffDirectoryItem} from "@tradeos/contracts";
import {useWorkspace} from "../workspace/use-workspace";
import {useApiFetch} from "../../../lib/use-api-fetch";
import {getOfflineQueue} from "../../../lib/offline-sync";
import {Button} from "../ui/button";
import {StatePanel} from "../ui/state-panel";
import {salonActorMatches,salonLocalDate,salonDayRange,type SalonActor} from "../../../lib/salon-workspace-model";
import {parseCommissionRate,earningsKey,decodeAttribution,saveAttribution,clearAttribution,confirmAttribution,validateServiceCandidates,validateEarningsReport,type PendingAttribution,type ServiceCandidate,type EarningsReport} from "../../../lib/salon-earnings-model";
import styles from "./salon-workspace.module.css";
export function SalonEarningsWorkspace(){
 const {session,account,role,businessContext,queue,contextBusy}=useWorkspace();
 if(!session||!account||contextBusy||businessContext?.business.id!==session.businessId)return <StatePanel variant="loading" title="Loading earnings review"/>;
 if(!["OWNER","ADMIN"].includes(role)||businessContext.business.businessType!=="SALON_BARBER")return <StatePanel variant="error" title="Earnings review access required" text="Only salon owners and administrators can assign service earnings."/>;
 const branch=businessContext.branches.find(b=>b.id===session.branchId&&b.active);
 if(!branch)return <StatePanel variant="error" title="Active branch required"/>;
 const actor={businessId:session.businessId,branchId:session.branchId,staffId:session.staffId,clientId:session.clientId,role};
 return <EarningsReview key={earningsKey(account.id,actor)+":"+branch.timezone} actor={actor} accountId={account.id} zone={branch.timezone} online={queue.online} branchName={branch.name}/>;
}
function EarningsReview({actor,accountId,zone,online,branchName}:{actor:SalonActor;accountId:string;zone:string;online:boolean;branchName:string}){
 const [date,setDate]=useState(()=>salonLocalDate(zone)),[bookingDate,setBookingDate]=useState(()=>salonLocalDate(zone));
 const [lineId,setLineId]=useState(""),[bookingId,setBookingId]=useState(""),[rate,setRate]=useState(""),[reason,setReason]=useState("");
 const [pending,setPending]=useState<PendingAttribution|null>(null),[ready,setReady]=useState(false),[recoveryError,setRecoveryError]=useState<string|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[notice,setNotice]=useState<string|null>(null);
 const locked=useRef(false),mounted=useRef(true),key=earningsKey(accountId,actor),endpoint="/v1/salon/service-attributions";
 const scope="?businessId="+encodeURIComponent(actor.businessId)+"&branchId="+encodeURIComponent(actor.branchId);
 let range:ReturnType<typeof salonDayRange>|null=null,bookingRange:ReturnType<typeof salonDayRange>|null=null;
 try{range=salonDayRange(date,zone);}catch{/* invalid date */}
 try{bookingRange=salonDayRange(bookingDate,zone);}catch{/* invalid date */}
 const dateScope=range?{businessId:actor.businessId,branchId:actor.branchId,...range}:null;
 const query=online&&range?scope+"&"+new URLSearchParams(range):null;
 const candidates=useApiFetch<unknown>(query?endpoint+"/candidates"+query:null);
 const report=useApiFetch<unknown>(query?endpoint+query:null);
 const bookings=useApiFetch<{bookings:SalonBooking[];hasMore:boolean}>(online&&bookingRange?"/v1/salon/bookings"+scope+"&"+new URLSearchParams(bookingRange):null);
 const directory=useApiFetch<{staff:StaffDirectoryItem[]}>(online?"/v1/staff?businessId="+encodeURIComponent(actor.businessId):null);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(()=>{try{setPending(decodeAttribution(window.sessionStorage.getItem(key),key));setReady(true);setRecoveryError(null);}catch(e){setRecoveryError(e instanceof Error?e.message:"Recovery unavailable.");}},[key]);
 let lines:ServiceCandidate[]|null=null,review:EarningsReport|null=null,verificationError:string|null=null;
 try{
  if(dateScope&&!candidates.loading&&!candidates.error&&candidates.data)lines=validateServiceCandidates(candidates.data,dateScope);
  if(dateScope&&!report.loading&&!report.error&&report.data)review=validateEarningsReport(report.data,dateScope);
 }catch(e){verificationError=e instanceof Error?e.message:"Earnings evidence unavailable.";}
 const appointments=!bookings.loading&&!bookings.error&&Array.isArray(bookings.data?.bookings)?bookings.data.bookings.filter(b=>b.businessId===actor.businessId&&b.branchId===actor.branchId&&b.state==="COMPLETED"):[];
 const names=new Map((Array.isArray(directory.data?.staff)?directory.data.staff:[]).filter(s=>s.businessId===actor.businessId).map(s=>[s.id,s.displayName]));
 const selected=lines?.find(l=>l.saleLineId===lineId),appointment=appointments.find(b=>b.bookingId===bookingId);
 const disabled=!online||!ready||Boolean(recoveryError)||busy||Boolean(pending)||!lines||!review||Boolean(verificationError);
 const canAssign=!disabled&&Boolean(selected&&appointment)&&!bookings.data?.hasMore;
 const money=(minor:number,currency:string)=>currency+" "+(minor/100).toLocaleString("en-GH",{minimumFractionDigits:2,maximumFractionDigits:2});
 const time=(value:string)=>new Intl.DateTimeFormat("en-GH",{timeZone:zone,hour:"2-digit",minute:"2-digit",hour12:false}).format(new Date(value));
 function refresh(){candidates.refetch();report.refetch();bookings.refetch();directory.refetch();}
 function selectLine(id:string){
  setLineId(id);const l=lines?.find(x=>x.saleLineId===id);
  setBookingId(l?.bookingId??"");setRate(l?.rateBps===null||l?.rateBps===undefined?"":String(l.rateBps/100));setReason("");setError(null);
 }
 async function send(p:PendingAttribution){
  if(!online||locked.current||!ready||recoveryError)return;
  locked.current=true;setBusy(true);setError(null);setNotice(null);
  try{
   const client=getOfflineQueue(),current=()=>mounted.current&&salonActorMatches(actor,client.sessions.load());
   if(!current())throw new Error("Workspace changed. Return to the original account.");
   saveAttribution(window.sessionStorage,key,p);setPending(p);
   const r=await client.authenticatedFetch(endpoint+scope,{method:"POST",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify(p.request)});
   if(!current())return;
   if(!r.ok){
    const body=await r.json().catch(()=>null) as {error?:string;message?:string}|null;
    if(!current())return;
    if([400,404,409].includes(r.status)&&["INVALID_SCOPE","INVALID_BOOKING","INVALID_ATTRIBUTION","SOURCE_UNAVAILABLE","COMMAND_CONFLICT","REVISION_CONFLICT","ATTRIBUTION_CONFLICT","BRANCH_NOT_FOUND"].includes(body?.error??"")){
     clearAttribution(window.sessionStorage,key,p);setPending(null);refresh();setError(body?.message??"Assignment rejected. Review the source records.");return;
    }
    throw new Error("Assignment confirmation unavailable. Retry the original request.");
   }
   const body:unknown=await r.json();if(!current())return;
   const replayed=confirmAttribution(p,body,actor);clearAttribution(window.sessionStorage,key,p);setPending(null);
   setNotice(replayed?"Previous service assignment confirmed.":"Service assignment saved.");setLineId("");setBookingId("");setRate("");setReason("");refresh();
  }catch(e){if(mounted.current)setError(e instanceof Error?e.message:"Assignment confirmation unavailable.");}
  finally{locked.current=false;if(mounted.current)setBusy(false);}
 }
 function assign(e:FormEvent){e.preventDefault();if(!canAssign||!selected||!appointment)return;try{
  const rateBps=parseCommissionRate(rate);
  if(!reason.trim()||reason.trim().length>500)throw new Error("Enter the agreed rate or correction reason.");
  void send({staffId:appointment.staffId,saleId:selected.saleId,request:{saleLineId:selected.saleLineId,bookingId:appointment.bookingId,commandId:crypto.randomUUID(),expectedRevision:selected.revision,rateBps,reason:reason.trim()}});
 }catch(e){setError(e instanceof Error?e.message:"Check assignment details.");}}
 return <section className={styles.shell}>
  <header className={styles.header}><div><p className={styles.eyebrow}>SALON & BARBER · {branchName}</p><h1>Staff earnings review</h1><p className={styles.muted}>Review attributed service revenue and estimated commissions.</p></div><div className={styles.actions}><Link href="/salon">Appointments</Link><Link href="/salon/earnings/settlements">Commission settlements</Link><Button variant="outline" disabled={!online||busy} onClick={refresh}>Refresh</Button></div></header>
  <div className={styles.toolbar}><label>Sale date<input aria-label="Sale date" type="date" value={date} disabled={busy||Boolean(pending)} onChange={e=>{setDate(e.target.value);setLineId("");setBookingId("");setRate("");setReason("");setNotice(null);}}/></label><p className={styles.muted}>Branch time: {zone}</p></div>
  <p className={styles.muted}>Estimates use posted net service revenue after accepted returns, not cash collected. No payroll, tips or payment is created here. Later returns may change earlier estimates.</p>
  {!online?<p role="status" className={styles.warning}>Offline — reconnect for verified service records.</p>:null}
  {error||recoveryError||verificationError?<p role="alert" className={styles.warning}>{error??recoveryError??verificationError}</p>:null}
  {notice?<p role="status" className={styles.success}>{notice}</p>:null}
  {pending?<div className={styles.panel}><strong>Unconfirmed service assignment</strong><p>Retry the exact request; do not record a replacement. This tab retains the request across reloads.</p><Button variant="primary" disabled={!online||busy} onClick={()=>void send(pending)}>Retry same assignment</Button></div>:null}
  {online&&(candidates.error||report.error)?<StatePanel variant="error" title="Earnings evidence unavailable" text={candidates.error??report.error??""} actionLabel="Retry" onAction={refresh}/>:null}
  {online&&(candidates.loading||report.loading)?<StatePanel variant="loading" title="Loading earnings evidence"/>:null}
  {online&&lines&&review&&!verificationError?<><div className={styles.panel}><h2>Service coverage</h2><p>{lines.filter(l=>l.revision>0).length} of {lines.length} posted service lines attributed</p><p className={styles.muted}>Totals include attributed service lines only. Unassigned services are not counted.</p></div>
   <div className={styles.grid}>{review.totals.map(t=><article className={styles.card} key={t.staffId+":"+t.currencyCode}><h2>{names.get(t.staffId)??"Staff unavailable"}</h2><p className={styles.muted}>{t.lineCount} attributed service line(s)</p><p>Retained service net: {money(t.serviceNetMinor,t.currencyCode)}</p><strong>{money(t.estimatedCommissionMinor,t.currencyCode)}</strong><p className={styles.muted}>Estimated commission · not payable</p></article>)}</div>
   {review.totals.length===0?<StatePanel variant="empty" title="No attributed earnings" text="Assign completed appointments to posted service lines to begin."/>:null}
  </>:null}
  <form className={styles.panel} onSubmit={assign}><h2>Assign or correct service earnings</h2><fieldset disabled={disabled}><div className={styles.fields}>
   <label>Posted service<select aria-label="Posted service" required value={lineId} onChange={e=>selectLine(e.target.value)}><option value="">Select service sale</option>{(lines??[]).map(l=><option key={l.saleLineId} value={l.saleLineId}>{time(l.saleCompletedAt)} · {l.serviceLabel} · {money(l.netMinor,l.currencyCode)} · {l.saleId.slice(0,8)} / {l.saleLineId.slice(0,8)}{l.revision?" · assigned":""}</option>)}</select></label>
   <label>Appointment date<input aria-label="Appointment date" type="date" value={bookingDate} onChange={e=>{setBookingDate(e.target.value);setBookingId("");}}/></label>
   <label>Completed appointment<select aria-label="Completed appointment" required value={bookingId} onChange={e=>setBookingId(e.target.value)}><option value="">Select completed appointment</option>{appointments.map(b=><option key={b.bookingId} value={b.bookingId}>{time(b.startsAt)} · {b.serviceLabel} · {names.get(b.staffId)??"Staff unavailable"} · {b.chairCode}</option>)}</select></label>
   <label>Commission rate (%)<input aria-label="Commission rate (%)" required inputMode="decimal" value={rate} onChange={e=>setRate(e.target.value)} placeholder="e.g. 25"/></label>
   <label>Assignment reason<input aria-label="Assignment reason" required maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
  </div>
  {selected&&selected.revision>0?<p className={styles.muted}>Existing revision {selected.revision}. Saving creates an audited correction, not a duplicate earning.</p>:null}
  {appointment?<p className={styles.muted}>Assigned worker: {names.get(appointment.staffId)??"Staff unavailable"}</p>:null}
  {bookings.error||bookings.data?.hasMore?<p role="status" className={styles.warning}>Appointment list unavailable or incomplete. Select a verified date.</p>:null}
  <Button type="submit" variant="primary" disabled={!canAssign}>{selected?.revision?"Save correction":"Save service assignment"}</Button></fieldset></form>
 </section>;
}
