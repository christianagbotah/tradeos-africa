"use client";
import {useEffect,useRef,useState} from "react";
import Link from "next/link";
import type {DeliveryQuote,DeliveryQuoteDecision,DeliveryQuoteList,DeliveryQuoteResponse} from "@tradeos/contracts";
import {useWorkspace} from "../../../components/workspace/use-workspace";
import {useApiFetch} from "../../../../lib/use-api-fetch";
import {getOfflineQueue} from "../../../../lib/offline-sync";
import {readApiErrorMessage} from "../../../../lib/auth-fetch";
import styles from "../../../near-me/near-me.module.css";
const path="/v1/marketplace/merchant/delivery-quotes";
const money=(n:number,c:string)=>(c==="GHS"?"₵":c+" ")+(n/100).toLocaleString("en-GH",{minimumFractionDigits:2,maximumFractionDigits:2});
function minor(value:string):number|null{
 const clean=value.trim();if(!/^\d{1,14}(?:\.\d{1,2})?$/.test(clean))return null;
 const [whole,fraction=""]=clean.split("."),n=BigInt(whole!)*100n+BigInt(fraction.padEnd(2,"0"));return n<=BigInt(Number.MAX_SAFE_INTEGER)?Number(n):null;
}
export default function MerchantDeliveryQuotes(){
 const {session,role}=useWorkspace();
 if(!session||role!=="OWNER")return <p role="alert">Only business owners can review delivery quotations.</p>;
 return <Inbox key={[session.businessId,session.branchId,session.staffId,session.clientId].join(":")}/>;
}
function Inbox(){
 const {session,role,queue}=useWorkspace();
 const scope=session?"?businessId="+encodeURIComponent(session.businessId)+"&branchId="+encodeURIComponent(session.branchId):"";
 const resource=useApiFetch<DeliveryQuoteList>(session&&queue.online?path+scope:null);
 const [selected,setSelected]=useState<{quote:DeliveryQuote;decision:"QUOTED"|"DECLINED"}|null>(null),[fee,setFee]=useState("");
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState(""),[refreshRequired,setRefreshRequired]=useState(false);
 const lock=useRef(false),live=useRef(false);
 useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
 const feeMinor=minor(fee),valid=selected?.decision==="DECLINED"||feeMinor!==null&&Number.isSafeInteger((selected?.quote.listedSubtotalMinor??0)+feeMinor);
 function choose(q:DeliveryQuote,decision:"QUOTED"|"DECLINED"){setSelected({quote:q,decision});setFee("");setError("");setNotice("");}
 function refresh(){setSelected(null);setFee("");setError("");setNotice("");setRefreshRequired(false);resource.refetch();}
 async function confirm(){
  if(!session||role!=="OWNER"||!queue.online||!selected||!valid||lock.current||refreshRequired)return;
  const current=getOfflineQueue().sessions.load();
  if(!current||current.businessId!==session.businessId||current.branchId!==session.branchId||current.staffId!==session.staffId||current.clientId!==session.clientId||current.role!=="OWNER"){setError("Workspace changed. Refresh before continuing.");setRefreshRequired(true);return;}
  const {quote,decision}=selected;const payload:DeliveryQuoteDecision=decision==="QUOTED"?{expectedRevision:quote.revision,decision,deliveryMinor:feeMinor!}:{expectedRevision:quote.revision,decision};
  lock.current=true;setBusy(true);setError("");setNotice("");
  try{
   const res=await getOfflineQueue().authenticatedFetch(path+"/"+encodeURIComponent(quote.id)+"/decision"+scope,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
   if(!res.ok)throw Error(await readApiErrorMessage(res));
   const data=await res.json() as DeliveryQuoteResponse;
   if(data.quote?.id!==quote.id||data.quote.revision!==quote.revision+1||data.quote.state!==decision||data.quote.binding!==false||data.quote.paymentEnabled!==false||data.quote.dispatchEnabled!==false||data.quote.stockReserved!==false||data.quote.deliveryMinor!==(decision==="QUOTED"?feeMinor:null))throw Error("Decision acknowledgement unavailable. Refresh to verify.");
   if(!live.current)return;
   resource.setData(old=>old?{quotes:old.quotes.map(q=>q.id===data.quote.id?data.quote:q)}:old);setSelected(null);setFee("");setNotice(decision==="QUOTED"?"Delivery estimate sent. No stock reserved, order booked or payment collected.":"Quotation declined.");resource.refetch();
  }catch(e){if(live.current){setError((e instanceof Error?e.message:"Decision failed.")+" Refresh inbox before another decision.");setRefreshRequired(true);}}
  finally{lock.current=false;if(live.current)setBusy(false);}
 }
 return <main className={styles.page}><Link href="/marketplace">← Online storefront</Link><h1>Delivery quotations</h1><p className={styles.notice}>Review requests for this branch. Delivery fees are manual estimates. A quotation is not a confirmed order, reservation or payment.</p>
 <button className={styles.secondary} disabled={busy||!queue.online||resource.loading} onClick={refresh}>Refresh quotation inbox</button>
 {!queue.online?<p role="status">Connect to review quotations.</p>:resource.loading?<p role="status">Loading quotations…</p>:resource.error?<p role="alert">{resource.error}</p>:!resource.data?.quotes.length?<p>No delivery quotations.</p>:<div className={styles.grid}>{resource.data.quotes.map(q=><article className={styles.card} key={q.id}><h2>{q.destinationLocality}</h2><strong>{q.state==="REQUESTED"?"Awaiting quote":q.state==="QUOTED"?"Estimate sent":q.state}</strong><small>Request {q.id.slice(0,8)} · expires {new Date(q.expiresAt).toLocaleString()}</small><ul>{q.lines.map(l=><li key={l.unitId}>{l.name} × {l.quantity}</li>)}</ul><span>Listed subtotal: {money(q.listedSubtotalMinor,q.currencyCode)}</span>{q.deliveryMinor!==null&&q.estimatedSubtotalWithDeliveryMinor!==null?<><span>Delivery estimate: {money(q.deliveryMinor,q.currencyCode)}</span><strong>Estimated subtotal with delivery: {money(q.estimatedSubtotalWithDeliveryMinor,q.currencyCode)}</strong></>:null}
 {q.state==="REQUESTED"?<div className={styles.actions}><button className={styles.primary} disabled={busy||refreshRequired} onClick={()=>choose(q,"QUOTED")}>Prepare estimate</button><button className={styles.secondary} disabled={busy||refreshRequired} onClick={()=>choose(q,"DECLINED")}>Decline</button></div>:null}</article>)}</div>}
 {selected&&queue.online?<section className={styles.card} aria-label="Confirm delivery quotation"><h2>{selected.decision==="QUOTED"?"Review delivery estimate":"Decline quotation?"}</h2><p>{selected.quote.destinationLocality} · listed subtotal {money(selected.quote.listedSubtotalMinor,selected.quote.currencyCode)}</p>
 {selected.decision==="QUOTED"?<><label className={styles.field}>Estimated delivery fee<input inputMode="decimal" value={fee} disabled={busy} onChange={e=>setFee(e.target.value)} placeholder="0.00"/></label>{valid&&feeMinor!==null?<strong>Estimated subtotal with delivery: {money(selected.quote.listedSubtotalMinor+feeMinor,selected.quote.currencyCode)}</strong>:null}<small>Enter a reviewed fee for the destination community. Stock and prices will be rechecked. No payment is collected.</small></>:null}
 <div className={styles.actions}><button className={styles.secondary} disabled={busy} onClick={()=>setSelected(null)}>Cancel edit</button><button className={styles.primary} disabled={busy||!valid||refreshRequired} onClick={()=>void confirm()}>{selected.decision==="QUOTED"?"Send estimate":"Confirm decline"}</button></div></section>:null}
 {error?<p role="alert" className={styles.notice}>{error}</p>:null}{notice?<p role="status" className={styles.notice}>{notice}</p>:null}</main>;
}
