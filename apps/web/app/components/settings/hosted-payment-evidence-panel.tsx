"use client";
import {useEffect,useState} from "react";
import {getOfflineQueue} from "../../../lib/offline-sync";
import {MoneyValue} from "../business/money-value";
import {Button} from "../ui/button";
import {readHostedEvidence,type HostedEvidenceSnapshot} from "./hosted-payment-evidence-model";
const names:Record<string,string>={HUBTEL:"Hubtel",PAYSTACK:"Paystack",FLUTTERWAVE:"Flutterwave"};
const status={VERIFIED_RECEIPT:"Verified receipt recorded",UNPAID_OR_UNCONFIRMED:"Unpaid or unconfirmed",REVIEW_REQUIRED:"Review required"};
export function HostedPaymentEvidencePanel({businessId,branchId,online,refreshKey}:{businessId:string;branchId:string;online:boolean;refreshKey:number}){
 const [snapshot,setSnapshot]=useState<HostedEvidenceSnapshot|null>(null);
 const [error,setError]=useState(false);
 const [loading,setLoading]=useState(false);
 const [reload,setReload]=useState(0);
 useEffect(()=>{
  setSnapshot(null);setError(false);
  if(!online){setLoading(false);return;}
  let current=true;setLoading(true);
  const abort=new AbortController();
  const path="/v1/businesses/"+encodeURIComponent(businessId)+"/payment-gateways/live-evidence?"+new URLSearchParams({branchId,limit:"50"});
  void getOfflineQueue().authenticatedFetch(path,{method:"GET",cache:"no-store",redirect:"error",signal:abort.signal}).then(async response=>{
   if(!response.ok)throw Error("Evidence unavailable");
   const data=readHostedEvidence(await response.json(),businessId,branchId);
   if(current)setSnapshot(data);
  }).catch(()=>{if(current)setError(true);}).finally(()=>{if(current)setLoading(false);});
  return ()=>{current=false;abort.abort();};
 },[businessId,branchId,online,refreshKey,reload]);
 const visible=online&&snapshot?.businessId===businessId&&snapshot.branchId===branchId?snapshot:null;
 return <section aria-label="Hosted electronic payment review" style={{display:"grid",gap:12,padding:16,border:"1px solid var(--tos-color-border,#cbd5e1)",borderRadius:12}}>
  <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:12,flexWrap:"wrap"}}><h3 style={{margin:0}}>Paystack &amp; Flutterwave</h3><Button type="button" variant="secondary" disabled={!online||loading} onClick={()=>setReload(v=>v+1)}>Refresh evidence</Button></div>
  <p style={{margin:0}}>Live collection is not released. This review is read-only and cannot initiate, retry or settle payments.</p>
  {!online?<p role="status">Connect to review current evidence. Offline results are not shown.</p>:loading?<p role="status">Loading branch evidence…</p>:error?<p role="alert">Current evidence is unavailable. Do not assume a payment is paid or unpaid.</p>:visible?<>
   <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(160px,1fr))",gap:12}}>
    <div><small>Preferred provider</small><br/><strong>{names[visible.preferredProvider]??visible.preferredProvider}</strong></div>
    <div><small>Reviewed methods</small><br/><strong>{visible.admittedMethods.length?visible.admittedMethods.map(m=>m==="MOMO"?"Mobile money":"Card").join(", "):"None available"}</strong></div>
   </div>
   {visible.attempts.length?<div style={{display:"grid",gap:8}}>{visible.attempts.map(a=><article key={a.attemptId} style={{display:"grid",gap:6,padding:12,border:"1px solid var(--tos-color-border,#cbd5e1)",borderRadius:10}}>
    <div style={{display:"flex",justifyContent:"space-between",gap:8,flexWrap:"wrap"}}><strong>{names[a.provider]} · {a.paymentMethod==="MOMO"?"MoMo":"Card"}</strong><MoneyValue minor={a.amountMinor} currencyCode="GHS"/></div>
    <span>{status[a.recordedPayment]}</span><small>Attempt: {a.state.toLowerCase().replaceAll("_"," ")}</small><small style={{overflowWrap:"anywhere"}}>Sale: {a.saleId}</small><small>Updated: {new Date(a.updatedAt).toLocaleString()}</small>
   </article>)}</div>:<p>No hosted payment attempts in the selected branch.</p>}
   {visible.hasMore?<small>Showing the 50 most recently updated attempts, not the full payment history.</small>:null}
   <small>A recorded payment receipt is not proof of bank settlement or payout.</small>
  </>:null}
 </section>;
}
