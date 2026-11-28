"use client";
import {useState,useRef,useEffect} from "react";
import Link from "next/link";
import {DELIVERY_VEHICLE_TYPES,type DeliveryRider,type DeliveryRosterResponse,type DeliveryRiderResponse,type DeliveryVehicleType,type DeliveryAvailability} from "@tradeos/contracts";
import {useWorkspace} from "../../../components/workspace/use-workspace";
import {useApiFetch} from "../../../../lib/use-api-fetch";
import {getOfflineQueue} from "../../../../lib/offline-sync";
import {readApiErrorMessage} from "../../../../lib/auth-fetch";
import styles from "../../../near-me/near-me.module.css";
const path="/v1/marketplace/delivery";
type StaffList={staff:import("@tradeos/contracts").StaffDirectoryItem[]};
const status=(a:DeliveryAvailability)=>a==="AVAILABLE"?"Available":a==="UNAVAILABLE"?"Unavailable":"Off duty";
const vehicle=(v:string)=>v.toLowerCase().replaceAll("_"," ");
export default function DeliveryRoster(){
 const {session,role}=useWorkspace();
 if(!session||!["OWNER","STAFF"].includes(role??""))return <p role="alert">Delivery roster access is unavailable.</p>;
 return <Workspace key={[session.businessId,session.branchId,session.staffId,session.clientId,role].join(":")}/>;
}
function Workspace(){
 const {session,role,queue}=useWorkspace(),owner=role==="OWNER";
 const scope=session?"?businessId="+encodeURIComponent(session.businessId)+"&branchId="+encodeURIComponent(session.branchId):"";
 const roster=useApiFetch<DeliveryRosterResponse>(session&&queue.online&&owner?path+"/roster"+scope:null);
 const self=useApiFetch<DeliveryRiderResponse>(session&&queue.online&&!owner?path+"/me"+scope:null);
 const staff=useApiFetch<StaffList>(session&&queue.online&&owner?"/v1/staff?businessId="+encodeURIComponent(session.businessId):null);
 const [staffId,setStaffId]=useState(""),[kind,setKind]=useState<DeliveryVehicleType>("MOTORBIKE"),[area,setArea]=useState(""),[enabled,setEnabled]=useState(true);
 const [expected,setExpected]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const lock=useRef(false);
 const [now,setNow]=useState(()=>Date.now());
 useEffect(()=>{const tick=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(tick);},[]);
 function effective(r:DeliveryRider):DeliveryAvailability{return r.availability==="AVAILABLE"&&(!r.availabilityExpiresAt||!(Date.parse(r.availabilityExpiresAt)>now))?"OFF_DUTY":r.availability;}
 function edit(r?:DeliveryRider){setStaffId(r?.staffId??"");setKind(r?.vehicleType??"MOTORBIKE");setArea(r?.serviceArea??"");setEnabled(r?.enabled??true);setExpected(r?.revision??0);setError("");}
 async function mutate(url:string,method:"PUT"|"POST",body:unknown){
  if(!session||!queue.online||lock.current)return;
  const current=getOfflineQueue().sessions.load();
  if(!current||current.businessId!==session.businessId||current.branchId!==session.branchId||current.staffId!==session.staffId||current.clientId!==session.clientId||current.role!==role){setError("Workspace changed. Refresh before continuing.");return;}
  lock.current=true;setBusy(true);setError("");setNotice("");
  try{
   const res=await getOfflineQueue().authenticatedFetch(url+scope,{method,headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
   if(!res.ok)throw Error(await readApiErrorMessage(res));
   const data=await res.json() as DeliveryRiderResponse;if(!data.rider?.id||data.dispatchEnabled!==false)throw Error("Save acknowledgement unavailable. Refresh before retrying.");
   if(owner){roster.setData(old=>({dispatchEnabled:false,riders:[...(old?.riders??[]).filter(r=>r.id!==data.rider.id),data.rider]}));edit(data.rider);roster.refetch();}
   else{self.setData(data);self.refetch();}
   setNotice(owner?"Rider profile saved.":"Duty status saved.");
  }catch(e){setError(e instanceof Error?e.message:"Save failed. Refresh to verify.");}
  finally{lock.current=false;setBusy(false);}
 }
 const eligibleStaff=(staff.data?.staff??[]).filter(s=>s.role==="STAFF"&&s.active&&s.access.membershipStatus==="ACTIVE"&&!roster.data?.riders.some(r=>r.staffId===s.id));
 return <main className={styles.page}><header>{owner?<Link href="/marketplace">← Online storefront</Link>:null}<h1>{owner?"Delivery personnel":"My delivery availability"}</h1><p>Branch-scoped rider profiles and duty status. Dispatch, payment and tracking are not enabled.</p></header>
 {!queue.online?<p role="status">Connect to manage delivery availability.</p>:owner?<><button className={styles.secondary} disabled={busy} onClick={()=>{roster.refetch();staff.refetch();}}>Refresh roster</button>
 {roster.loading||staff.loading?<p role="status">Loading delivery personnel…</p>:roster.error||staff.error?<p role="alert">{roster.error||staff.error}</p>:<>
 <div className={styles.grid}>{roster.data?.riders.map(r=><article key={r.id} className={styles.card}><strong>{r.displayName}</strong><p>{vehicle(r.vehicleType)} · {r.serviceArea}</p><small>{!r.eligible?"Staff access inactive":!r.enabled?"Disabled":status(effective(r))}</small>{effective(r)==="AVAILABLE"&&r.availabilityExpiresAt?<small>Available until {new Date(r.availabilityExpiresAt).toLocaleTimeString()}</small>:null}<button className={styles.secondary} disabled={busy} onClick={()=>edit(r)}>Edit {r.displayName}</button></article>)}</div>
 <form className={styles.card} onSubmit={e=>{e.preventDefault();if(staffId&&area.trim())void mutate(path+"/roster/"+encodeURIComponent(staffId),"PUT",{expectedRevision:expected,vehicleType:kind,serviceArea:area,enabled});}}><h2>{expected?"Edit rider":"Add delivery staff"}</h2>
 {expected?<p>{roster.data?.riders.find(r=>r.staffId===staffId)?.displayName}</p>:<label className={styles.field}>Staff account<select required value={staffId} onChange={e=>setStaffId(e.target.value)}><option value="">Select existing staff</option>{eligibleStaff.map(s=><option value={s.id} key={s.id}>{s.displayName}</option>)}</select></label>}
 <p className={styles.meta}>Invite an active staff account through Team &amp; access first. Saving a profile resets duty to off duty.</p>
 <label className={styles.field}>Vehicle<select value={kind} onChange={e=>setKind(e.target.value as DeliveryVehicleType)}>{DELIVERY_VEHICLE_TYPES.map(v=><option value={v} key={v}>{vehicle(v)}</option>)}</select></label>
 <label className={styles.field}>Service area<input required maxLength={100} value={area} onChange={e=>setArea(e.target.value)} placeholder="Community or district"/></label>
 <label><input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)} disabled={!expected}/> Enabled</label>
 <div className={styles.actions}><button className={styles.primary} disabled={busy||!staffId||!area.trim()}>Save rider</button><button type="button" className={styles.secondary} disabled={busy} onClick={()=>edit()}>New rider</button></div></form></>}</>:self.loading?<p role="status">Loading your profile…</p>:self.error?<><p role="alert">{self.error}</p><button className={styles.secondary} onClick={()=>self.refetch()}>Refresh profile</button></>:self.data?<section className={styles.card}><h2>{self.data.rider.displayName}</h2><p>{vehicle(self.data.rider.vehicleType)} · {self.data.rider.serviceArea}</p><strong>{status(effective(self.data.rider))}</strong>{effective(self.data.rider)==="AVAILABLE"&&self.data.rider.availabilityExpiresAt?<p>Available until {new Date(self.data.rider.availabilityExpiresAt).toLocaleTimeString()}</p>:null}<p>Availability expires after 30 minutes. Renew it deliberately when ready.</p><div className={styles.actions}>{(["AVAILABLE","UNAVAILABLE","OFF_DUTY"] as const).map(a=><button key={a} className={a==="AVAILABLE"?styles.primary:styles.secondary} disabled={busy} onClick={()=>void mutate(path+"/me/availability","POST",{expectedRevision:self.data!.rider.revision,availability:a})}>{status(a)}</button>)}</div><button className={styles.secondary} disabled={busy} onClick={()=>self.refetch()}>Refresh status</button></section>:null}
 {error?<p role="alert">{error}</p>:null}{notice?<p role="status">{notice}</p>:null}</main>;
}
