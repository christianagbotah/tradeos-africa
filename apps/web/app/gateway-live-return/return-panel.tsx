"use client";
import {useEffect,useState} from "react";
import {readHostedReturn,type HostedReturnContext} from "./return-context";
export default function ReturnPanel(){
 const [context,setContext]=useState<HostedReturnContext|null>(null);
 const [ready,setReady]=useState(false);
 useEffect(()=>{
  setContext(readHostedReturn(window.location.search));
  window.history.replaceState(null,"",window.location.pathname);
  setReady(true);
 },[]);
 return <main style={{minHeight:"100dvh",display:"grid",placeItems:"center",padding:"clamp(16px,4vw,36px)",background:"#f5f7fa",color:"#111827"}}>
  <section aria-labelledby="payment-return-title" style={{boxSizing:"border-box",width:"100%",maxWidth:520,padding:"clamp(24px,5vw,36px)",border:"1px solid #dbe1e8",borderRadius:18,background:"#fff",display:"grid",gap:16}}>
   <p style={{margin:0,fontSize:13,letterSpacing:1,fontWeight:700,color:"#5b6678"}}>TRADEOS AFRICA</p>
   <h1 id="payment-return-title" style={{margin:0,fontSize:"clamp(25px,5vw,34px)",lineHeight:1.2}}>Payment status not confirmed</h1>
   <p role="status" style={{margin:0,lineHeight:1.6}}>Returning from a payment provider does not prove that the payment succeeded. Only an independent server verification can confirm receipt of funds.</p>
   {ready&&context?<div style={{padding:14,border:"1px solid #dbe1e8",borderRadius:10,display:"grid",gap:6}}>
    <strong>Original sale reference</strong>
    <code style={{overflowWrap:"anywhere",fontSize:13}}>{context.saleId}</code>
    <small style={{color:"#5b6678"}}>Unverified navigation reference. Use the original sale in your POS.</small>
   </div>:ready?<p role="alert" style={{margin:0}}>No valid sale reference was supplied. Find the original sale in TradeOS before continuing.</p>:null}
   <p style={{margin:0,lineHeight:1.6}}>If you started payment on your phone, return to the TradeOS app. Do not create another sale or request another payment while the original payment is unresolved.</p>
   <a href="/sales" style={{padding:"14px 18px",borderRadius:10,background:"#172338",color:"#fff",fontWeight:700,textAlign:"center",textDecoration:"none"}}>Open Sales</a>
   <small style={{color:"#5b6678"}}>Sign in with the original business and branch to review the sale. This page does not charge, retry, cancel or settle payments.</small>
  </section>
 </main>;
}
