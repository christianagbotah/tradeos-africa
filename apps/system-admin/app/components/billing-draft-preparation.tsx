"use client";
import {useState} from "react";
import {Banner} from "./admin-ui";
import {usePlatformAdminSession} from "./platform-admin-session";
export type DraftContext={subscriptionId:string;businessName:string;planName:string;periodStart:string|null;periodEnd:string|null;currentPlanPrice:{currencyCode:string};subscriptionVersion:string;planVersion:string;currencySymbol:string};
export function DraftPreparation({row,close,onPrepared,periodKind="CURRENT"}:{row:DraftContext;close:()=>void;onPrepared:()=>void;periodKind?:"CURRENT"|"NEXT"|"TRIAL_FIRST"}){
 const {apiFetch}=usePlatformAdminSession();
 const [requestId]=useState(()=>crypto.randomUUID());
 const [subtotal,setSubtotal]=useState(""),[tax,setTax]=useState(""),[dueDate,setDueDate]=useState(""),[reference,setReference]=useState(""),[reason,setReason]=useState("");
 const [busy,setBusy]=useState(false),[error,setError]=useState("");
 async function prepare(){
  if(busy)return;setBusy(true);setError("");
  try{
   const res=await apiFetch("/api/admin/billing/subscriptions/"+encodeURIComponent(row.subscriptionId)+"/draft",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({periodKind,requestId,subscriptionVersion:row.subscriptionVersion,planVersion:row.planVersion,currencyCode:row.currentPlanPrice.currencyCode,subtotal,tax,dueDate,reviewReference:reference,reason})});
   const result=await res.json().catch(()=>({}));
   if(!res.ok||result.status!=="DRAFT")throw new Error(result.message??"Draft could not be prepared.");
   onPrepared();
  }catch(e){setError(e instanceof Error?e.message:"Draft could not be prepared.");}finally{setBusy(false);}
 }
 return <form className="admin-billing-card" onSubmit={e=>{e.preventDefault();void prepare();}}>
  <strong>Prepare {periodKind==="TRIAL_FIRST"?"first paid period":periodKind==="NEXT"?"next-period":"current-period"} draft — {row.businessName}</strong>
  <p>{row.planName} · {row.periodStart?.slice(0,10)} – {row.periodEnd?.slice(0,10)} (UTC)</p>
  <p>Enter amounts from an approved commercial record, including the agreed paid subscription terms for a trial conversion. Tax must be explicitly reviewed; no amount is inferred. This draft cannot be collected or seen by merchants.</p>
  <label>Reviewed subtotal ({row.currencySymbol})<input className="admin-field__input" required inputMode="decimal" value={subtotal} onChange={e=>setSubtotal(e.target.value)} disabled={busy}/></label>
  <label>Reviewed tax ({row.currencySymbol})<input className="admin-field__input" required inputMode="decimal" value={tax} onChange={e=>setTax(e.target.value)} disabled={busy}/></label>
  <label>Due date (UTC)<input className="admin-field__input" required type="date" value={dueDate} onChange={e=>setDueDate(e.target.value)} disabled={busy}/></label>
  <label>Approved pricing and tax reference<input className="admin-field__input" required maxLength={500} value={reference} onChange={e=>setReference(e.target.value)} disabled={busy}/></label>
  <label>Preparation reason<input className="admin-field__input" required maxLength={500} value={reason} onChange={e=>setReason(e.target.value)} disabled={busy}/></label>
  {error&&<Banner tone="danger" title="Draft not confirmed">{error}</Banner>}
  <button className="admin-secondary-button" type="submit" disabled={busy}>{busy?"Preparing…":"Save internal draft"}</button>
  <button className="admin-secondary-button" type="button" onClick={close} disabled={busy}>Cancel</button>
 </form>;
}
