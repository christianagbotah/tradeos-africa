"use client";
import {useRef,useState} from "react";
import Link from "next/link";
import {pickupCashMinor,type PickupRequest,type PickupRequestList,type PickupRequestResponse} from "@tradeos/contracts";
import {useWorkspace} from "../../../components/workspace/use-workspace";
import {useApiFetch} from "../../../../lib/use-api-fetch";
import {getOfflineQueue} from "../../../../lib/offline-sync";
import {readApiErrorMessage} from "../../../../lib/auth-fetch";
import styles from "../../../near-me/near-me.module.css";
import {receiptUrl} from "../../../../lib/receipt-document";
const path="/v1/marketplace/merchant/pickup-requests";
const money=(n:number,c:string)=>(c==="GHS"?"₵":c+" ")+(n/100).toLocaleString("en-GH",{minimumFractionDigits:2,maximumFractionDigits:2});
export default function MerchantPickupRequests(){
 const {session,role}=useWorkspace();
 if(!session||role!=="OWNER")return <p role="alert">Only business owners can review pickup requests.</p>;
 return <Inbox key={[session.businessId,session.branchId,session.staffId,session.clientId].join(":")}/>;
}
function Inbox(){
 const {session,role,queue}=useWorkspace();
 const scope=session?"?businessId="+encodeURIComponent(session.businessId)+"&branchId="+encodeURIComponent(session.branchId):"";
 const resource=useApiFetch<PickupRequestList>(session&&queue.online?path+scope:null);
 const [selected,setSelected]=useState<{order:PickupRequest;decision:"ACKNOWLEDGED"|"DECLINED"|"RESERVE"|"COMPLETE_CASH"}|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const lock=useRef(false);
 const [cash,setCash]=useState("");
 const cashValid=selected?.decision==="COMPLETE_CASH"&&pickupCashMinor(cash)===selected.order.subtotalMinor;
 async function confirm(){
  if(!session||role!=="OWNER"||!queue.online||!selected||lock.current)return;
  const current=getOfflineQueue().sessions.load();
  if(!current||current.businessId!==session.businessId||current.branchId!==session.branchId||current.staffId!==session.staffId||current.clientId!==session.clientId||current.role!=="OWNER"){setError("Workspace changed. Refresh before continuing.");return;}
  if(selected.decision==="COMPLETE_CASH"&&!cashValid){setError("Enter the exact cash received before confirming.");return;}
  lock.current=true;setBusy(true);setError("");setNotice("");
  try{
   const res=await getOfflineQueue().authenticatedFetch(path+"/"+selected.order.id+(selected.decision==="RESERVE"?"/reserve":selected.decision==="COMPLETE_CASH"?"/complete-cash":"/decision")+scope,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({expectedRevision:selected.order.revision,...(selected.decision==="RESERVE"?{}:selected.decision==="COMPLETE_CASH"?{expectedTotalMinor:selected.order.subtotalMinor,cashReceivedMinor:pickupCashMinor(cash),confirmCashReceived:true}:{decision:selected.decision})})});
   if(!res.ok)throw Error(await readApiErrorMessage(res));
   const data=await res.json() as PickupRequestResponse;
   resource.setData(old=>old?{...old,requests:old.requests.map(r=>r.id===data.request.id?data.request:r)}:old);
   setSelected(null);setCash("");setNotice(data.request.state==="COMPLETED"?"Cash collection recorded in POS. Receipt "+(data.saleId?.slice(0,8).toUpperCase()??"available in sales history")+".":data.request.stockReserved?"Stock held temporarily. No payment or sale posted.":"Decision recorded. No sale or payment was posted.");resource.refetch();
  }catch(e){setError(e instanceof Error?e.message:"Decision failed. Refresh to verify.");}
  finally{lock.current=false;setBusy(false);}
 }
 return <main className={styles.page}><Link href="/marketplace">← Online storefront</Link><h1>Pickup requests</h1><p className={styles.notice}>Branch-scoped customer requests. Eligible stock is held at submission until expiry. Acknowledgement is not price confirmation or payment.</p>
  <button className={styles.secondary} disabled={busy||!queue.online||resource.loading} onClick={()=>{setSelected(null);resource.refetch();}}>Refresh inbox</button>
  {!queue.online?<p role="status">Connect to review requests.</p>:resource.loading?<p role="status">Loading requests…</p>:resource.error?<p role="alert">{resource.error}</p>:!resource.data?.requests.length?<p>No customer requests.</p>:<div className={styles.grid}>{resource.data.requests.map(r=><article className={styles.card} key={r.id}><strong>{r.state==="ACKNOWLEDGED"?"Acknowledged":r.state==="REQUESTED"?"Awaiting review":r.state}</strong><p>Request {r.id.slice(0,8)} · {money(r.subtotalMinor,r.currencyCode)}</p>{r.state==="COMPLETED"&&r.collection?<small>Cash collection recorded: {money(r.collection.amountMinor,r.currencyCode)} · {new Date(r.collection.receivedAt).toLocaleString()}</small>:<small>Expires {new Date(r.expiresAt).toLocaleString()}</small>}{r.stockReserved&&r.stockHoldExpiresAt?<p role="status">Stock held until {new Date(r.stockHoldExpiresAt).toLocaleString()}</p>:r.stockHoldExpiresAt&&r.state!=="COMPLETED"?<p>Stock hold ended</p>:null}<ul>{r.lines.map(l=><li key={l.unitId}>{l.name} · {l.unitLabel} × {l.quantity}</li>)}</ul><div className={styles.actions}>{r.state==="COMPLETED"&&r.merchantSaleId&&receiptUrl(r.merchantSaleId)?<Link className={styles.secondary} href={receiptUrl(r.merchantSaleId)!}>View receipt</Link>:null}{resource.data?.cashCollectionEnabled&&r.state==="ACKNOWLEDGED"&&r.stockReserved&&r.subtotalMinor>0?<button disabled={busy} className={styles.primary} onClick={()=>{setCash("");setSelected({order:r,decision:"COMPLETE_CASH"});}}>Record cash collection</button>:null}{r.state==="REQUESTED"?<button disabled={busy} className={styles.primary} onClick={()=>setSelected({order:r,decision:"ACKNOWLEDGED"})}>Acknowledge</button>:null}{resource.data?.stockHoldsEnabled&&r.state==="ACKNOWLEDGED"&&!r.stockHoldExpiresAt?<button disabled={busy} className={styles.primary} onClick={()=>setSelected({order:r,decision:"RESERVE"})}>Hold tracked stock</button>:null}{["REQUESTED","ACKNOWLEDGED"].includes(r.state)?<button disabled={busy} className={styles.secondary} onClick={()=>setSelected({order:r,decision:"DECLINED"})}>Decline</button>:null}</div></article>)}</div>}
  {selected?<section className={styles.card} role="region" aria-label="Confirm decision"><h2>{selected.decision==="COMPLETE_CASH"?"Confirm cash physically received":selected.decision==="RESERVE"?"Hold tracked stock for up to 30 minutes?":selected.decision==="ACKNOWLEDGED"?"Acknowledge request?":"Decline request?"}</h2><p>Request {selected.order.id.slice(0,8)}. {selected.decision==="COMPLETE_CASH"?"Record the cash already received for this exact request. This posts a POS sale only if the stock and prices are still valid. No electronic payment is initiated.":selected.decision==="RESERVE"?"Only eligible tracked products can be held. No sale, valuation or payment is posted.":"This updates the customer’s request only."}</p>{selected.decision==="COMPLETE_CASH"?<><strong>Amount due: {money(selected.order.subtotalMinor,selected.order.currencyCode)}</strong><label>Cash received<input aria-label="Cash received" type="text" inputMode="decimal" value={cash} onChange={e=>setCash(e.target.value)} disabled={busy}/></label>{cash&&!cashValid?<p role="status">Enter the exact amount due.</p>:null}</>:null}<div className={styles.actions}><button className={styles.secondary} disabled={busy} onClick={()=>{setSelected(null);setCash("");}}>Cancel</button><button className={styles.primary} disabled={busy||!queue.online||(selected.decision==="COMPLETE_CASH"&&!cashValid)} onClick={()=>void confirm()}>{selected.decision==="COMPLETE_CASH"?"Confirm received cash and post sale":"Confirm decision"}</button></div></section>:null}
  {error?<p role="alert">{error}</p>:null}{notice?<p role="status">{notice}</p>:null}
 </main>;
}
