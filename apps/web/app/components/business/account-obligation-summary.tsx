"use client";
import {useEffect,useState} from "react";
import {summarizeListedObligations} from "@tradeos/contracts";
import {useWorkspace} from "../workspace/use-workspace";
import {useApiFetch} from "../../../lib/use-api-fetch";
import {MoneyValue} from "./money-value";

type Detail={customer?:{id:string};supplier?:{id:string};obligations:unknown};
export function AccountObligationSummary({kind,id}:{kind:"customer"|"supplier";id:string}){
 const {session,role}=useWorkspace();
 const [online,setOnline]=useState(false);
 useEffect(()=>{
  const update=()=>setOnline(navigator.onLine);
  update();window.addEventListener("online",update);window.addEventListener("offline",update);
  return()=>{window.removeEventListener("online",update);window.removeEventListener("offline",update);};
 },[]);
 const allowed=!!session&&["OWNER","ADMIN","MANAGER","ACCOUNTANT"].includes(role);
 const path=online&&allowed&&session?"/v1/"+kind+"s/"+encodeURIComponent(id)+"?businessId="+encodeURIComponent(session.businessId):null;
 const {data,loading,error,refetch}=useApiFetch<Detail>(path);
 if(!allowed||!session)return null;
 const summary=online&&!loading&&!error&&data?.[kind]?.id===id?summarizeListedObligations(data.obligations,Date.now()):null;
 return <section className="tos-section" aria-label="Obligation overview">
  <div className="tos-section__head"><h3 className="tos-section__title">Obligation overview</h3><button type="button" disabled={!online||loading} onClick={refetch}>Refresh</button></div>
  <div className="tos-section__body--padded">
   {!online?<p>Connect to review current obligations.</p>:loading?<p>Loading account detail…</p>:summary?<><p>Listed open obligations ({summary.openCount}): <MoneyValue minor={summary.openMinor} currencyCode={session.currencyCode}/></p><p>Past due ({summary.pastDueCount}): <MoneyValue minor={summary.pastDueMinor} currencyCode={session.currencyCode}/></p><small>Based on the obligations returned for this account and device time. Not a full account balance or a payment instruction.</small></>:<p>Could not verify obligation detail. Refresh to try again.</p>}
  </div>
 </section>;
}
