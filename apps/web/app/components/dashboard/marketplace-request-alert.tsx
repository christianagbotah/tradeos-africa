"use client";
import {useEffect} from "react";
import Link from "next/link";
import {useWorkspace} from "../workspace/use-workspace";
import {useApiFetch} from "../../../lib/use-api-fetch";
import type {PickupRequestSummary} from "@tradeos/contracts";
export function MarketplaceRequestAlert(){
 const {session,role,queue}=useWorkspace();
 if(!session||role!=="OWNER"||!queue.online)return null;
 return <ScopedAlert key={[session.businessId,session.branchId,session.staffId,session.clientId].join(":")}/>;
}
function ScopedAlert(){
 const {session}=useWorkspace();
 const scope=session?"?businessId="+encodeURIComponent(session.businessId)+"&branchId="+encodeURIComponent(session.branchId):null;
 const resource=useApiFetch<PickupRequestSummary>(scope?"/v1/marketplace/merchant/pickup-requests/summary"+scope:null);
 const {refetch,error,loading}=resource;
 useEffect(()=>{
  if(error||loading)return;
  const refresh=()=>{if(document.visibilityState==="visible")refetch();};
  const timer=window.setInterval(refresh,30000);
  document.addEventListener("visibilitychange",refresh);
  return()=>{window.clearInterval(timer);document.removeEventListener("visibilitychange",refresh);};
 },[refetch,error,loading]);
 const data=resource.data;
 if(error||!session||!data||data.businessId!==session.businessId||data.branchId!==session.branchId||data.pendingCount<=0)return null;
 return <section className="tos-section" aria-label="Marketplace requests awaiting review"><div className="tos-section__head"><h2 className="tos-section__title">New pickup requests</h2><Link href="/marketplace/requests">Open inbox →</Link></div><div className="tos-section__body" role="status">{data.pendingCount.toLocaleString("en-GH")} {data.pendingCount===1?"request needs":"requests need"} review. Last checked {new Date(data.checkedAt).toLocaleTimeString("en-GH")}. No payment has been confirmed.</div></section>;
}
