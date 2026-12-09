"use client";
import {useEffect,useRef,useState} from "react";
import {pickupQuantityLimit,pickupAvailabilityLabel,deliveryQuoteRecoveryKey,decodeDeliveryQuoteRecovery,deliveryQuoteMatchesInput,deliveryQuoteMatchesRecovery,isDeliveryQuote,type DeliveryQuoteRecovery,type DeliveryQuoteRecoveryResponse,type DeliveryQuote,type DeliveryQuoteInput,type DeliveryQuoteList,type DeliveryQuoteResponse,type MarketplaceDetailResponse} from "@tradeos/contracts";
import {generateUuid} from "../../lib/offline-sync";
import styles from "./near-me.module.css";
import {confirmAction} from "../components/ui/action-dialog";
import {DeliveryOrderPanel} from "./delivery-order-panel";
export type QuoteSession={userId:string;name:string;accessToken:string};
const path="/v1/marketplace/delivery-quotes";
const money=(n:number,c:string)=>(c==="GHS"?"₵":c+" ")+(n/100).toLocaleString("en-GH",{minimumFractionDigits:2,maximumFractionDigits:2});
const labels={REQUESTED:"Awaiting quotation",QUOTED:"Estimate received",DECLINED:"Declined",CANCELLED:"Cancelled",EXPIRED:"Expired"} as const;
class StockChanged extends Error{}
type Line={unitId:string;name:string;priceMinor:number;quantity:number};
async function request<T>(session:QuoteSession,url:string,method="GET",body?:unknown):Promise<T>{
 const res=await fetch(url,{method,cache:"no-store",credentials:"omit",headers:{Authorization:"Bearer "+session.accessToken,"Content-Type":"application/json"},...(body===undefined?{}:{body:JSON.stringify(body)})});
 const data=await res.json().catch(()=>({}));if(res.status===409&&data.error==="MARKETPLACE_STOCK_CHANGED")throw new StockChanged("Stock changed. Refresh the menu and review quantities before a new enquiry.");if(!res.ok)throw Error(res.status===401?"Sign in again to continue.":data.message??"Quotation unavailable. Refresh and review.");return data as T;
}

export function DeliveryQuotePanel({detail,session,onRefreshStock}:{detail:MarketplaceDetailResponse|null;session:QuoteSession|null;onRefreshStock:(id:string)=>void}){
 if(!session)return detail?.storefront.delivery?<section className={styles.card} aria-label="Delivery quotations"><h2>Delivery quotations</h2><p>Sign in with your customer account to request an estimate. No order or payment is placed.</p></section>:null;
 return <QuoteWorkspace key={session.userId} detail={detail} session={session} onRefreshStock={onRefreshStock}/>;
}
function QuoteWorkspace({detail,session,onRefreshStock}:{detail:MarketplaceDetailResponse|null;session:QuoteSession;onRefreshStock:(id:string)=>void}){
 const [items,setItems]=useState<Line[]>([]),[storeId,setStoreId]=useState(""),[locality,setLocality]=useState(""),[consent,setConsent]=useState(false),[pending,setPending]=useState<DeliveryQuoteRecovery|null>(null),[journalReady,setJournalReady]=useState(false);
 const [quotes,setQuotes]=useState<DeliveryQuote[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState(""),[verified,setVerified]=useState(false);
 const [consumed,setConsumed]=useState<string[]>([]);
 const live=useRef(false),lock=useRef(false);
 async function run(fn:()=>Promise<void>){if(lock.current||!live.current)return;lock.current=true;setBusy(true);setError("");setNotice("");try{await fn();}catch(e){if(live.current)setError(e instanceof Error?e.message:"Quotation operation failed.");}finally{lock.current=false;if(live.current)setBusy(false);}}
 async function refresh(){const data=await request<DeliveryQuoteList>(session,path);if(live.current){if(!data.quotes.every(isDeliveryQuote))throw Error("Quotation history could not be verified.");setQuotes(data.quotes);setVerified(true);}}
 useEffect(()=>{live.current=true;void run(async()=>{const stored=decodeDeliveryQuoteRecovery(localStorage.getItem(deliveryQuoteRecoveryKey(session.userId)));setPending(stored);setJournalReady(true);await refresh();if(stored&&live.current)setNotice("Interrupted quotation found. Check its original outcome.");});return()=>{live.current=false;};},[]);
 useEffect(()=>{if(pending)return;if(detail?.storefront.id!==storeId){setItems([]);setStoreId(detail?.storefront.id??"");return;}
  if(!detail)return;
  if(items.some(l=>{const u=detail.units.find(x=>x.id===l.unitId);return !u||u.priceMinor!==l.priceMinor||l.quantity>pickupQuantityLimit(u.availableQuantity);})){setConsent(false);setError("Prices or availability changed. Review the adjusted selection.");}
  setItems(old=>old.flatMap(l=>{const unit=detail.units.find(u=>u.id===l.unitId);const max=pickupQuantityLimit(unit?.availableQuantity);return unit&&unit.priceMinor===l.priceMinor&&max>0?[{...l,quantity:Math.min(l.quantity,max)}]:[];}));
 },[detail,pending,storeId]);
 const units=detail?.storefront.delivery?detail.units.filter(u=>u.kind!=="SERVICE"):[];
 const subtotal=items.reduce((n,l)=>n+l.quantity*l.priceMinor,0),quantity=items.reduce((n,l)=>n+l.quantity,0);
 const community=locality.trim().replace(/ +/g," ");
 const valid=journalReady&&verified&&detail?.storefront.delivery&&storeId===detail.storefront.id&&items.length>0&&items.length<=20&&quantity<=200&&Number.isSafeInteger(subtotal)&&consent&&/^[\p{L}][\p{L}\p{M} .'-]{1,79}$/u.test(community);
 function change(u:MarketplaceDetailResponse["units"][number],q:number){
  if(pending||busy||!Number.isInteger(q))return;
  const max=pickupQuantityLimit(u.availableQuantity),n=Math.max(0,Math.min(q,max));if(q>max)setError("Quantity adjusted to current availability. Review the estimate.");else setError("");
  setItems(old=>{const other=old.filter(l=>l.unitId!==u.id);return n&&other.length<20?[...other,{unitId:u.id,name:u.name,priceMinor:u.priceMinor,quantity:n}]:other;});
 }
 function clear(record:DeliveryQuoteRecovery){
  const key=deliveryQuoteRecoveryKey(session.userId),current=decodeDeliveryQuoteRecovery(localStorage.getItem(key));
  if(current?.clientRequestId===record.clientRequestId)localStorage.removeItem(key);
 }
 function submit(){if(pending||!valid)return;const input:DeliveryQuoteInput={storefrontId:storeId,clientRequestId:generateUuid(),currencyCode:detail!.storefront.currencyCode,destinationLocality:community,shareLocalityConsent:true,lines:items.map(l=>({unitId:l.unitId,quantity:l.quantity,expectedPriceMinor:l.priceMinor}))};
  const record:DeliveryQuoteRecovery={version:1,clientRequestId:input.clientRequestId,storefrontId:input.storefrontId,createdAt:Date.now()};
  void run(async()=>{const key=deliveryQuoteRecoveryKey(session.userId);if(decodeDeliveryQuoteRecovery(localStorage.getItem(key)))throw Error("An earlier quotation is unresolved. Reopen the panel and check the original request.");localStorage.setItem(key,JSON.stringify(record));setPending(record);
   let data:DeliveryQuoteResponse;try{data=await request<DeliveryQuoteResponse>(session,path,"POST",input);}catch(e){if(e instanceof StockChanged&&live.current){clear(record);setPending(null);setItems([]);setConsent(false);onRefreshStock(input.storefrontId);}throw e;}
   if(!live.current)return;if(!deliveryQuoteMatchesInput(data.quote,input))throw Error("Quotation acknowledgement could not be verified. Check the original reference.");clear(record);setQuotes(old=>[data.quote,...old.filter(x=>x.id!==data.quote.id)]);setPending(null);setItems([]);setConsent(false);setNotice("Quotation request recorded. No stock reserved or payment collected.");
  });
 }
 function recover(){if(!pending)return;const record=pending;void run(async()=>{const result=await request<DeliveryQuoteRecoveryResponse>(session,path+"/by-client-request/"+encodeURIComponent(record.clientRequestId));if(!live.current)return;if(result.quote===null&&result.clientRequestId===record.clientRequestId){setNotice("No matching quotation is visible yet. Check again before discarding the reference.");return;}if(!deliveryQuoteMatchesRecovery(result,record))throw Error("Original quotation could not be verified.");const quote=result.quote;clear(record);setPending(null);setItems([]);setConsent(false);setQuotes(old=>[quote,...old.filter(q=>q.id!==quote.id)]);setNotice("Original quotation recovered. No new request was sent.");});}
 function discard(){if(!pending)return;const record=pending;void run(async()=>{if(!await confirmAction("Clear the local lookup reference? Check the original request and quotation history first. This does not cancel any submitted enquiry.",{title:"Clear recovery reference",confirmLabel:"Clear reference",danger:true})||!live.current)return;clear(record);setPending(null);setItems([]);setConsent(false);setNotice("Reference cleared. Refresh current stock and quotation history before submitting again.");setVerified(false);onRefreshStock(record.storefrontId);});}
 function cancel(q:DeliveryQuote){void run(async()=>{if(!await confirmAction("Cancel this delivery quotation?",{title:"Cancel quotation",confirmLabel:"Cancel quotation",cancelLabel:"Keep quotation",danger:true})||!live.current)return;const data=await request<DeliveryQuoteResponse>(session,path+"/"+encodeURIComponent(q.id)+"/cancel","POST",{expectedRevision:q.revision});if(!live.current)return;if(data.quote.id!==q.id||data.quote.state!=="CANCELLED"||data.quote.revision!==q.revision+1)throw Error("Cancellation not verified. Refresh history.");setQuotes(old=>old.map(x=>x.id===q.id?data.quote:x));setNotice("Quotation cancelled.");});}
 return <><section className={styles.card} aria-label="Delivery quotations"><h2>Delivery quotations</h2><p className={styles.notice}>Request a delivery estimate only. Availability and prices are checked, but stock is not reserved and no payment or delivery is booked.</p>
 {detail?.storefront.delivery?<><h3>{detail.storefront.name}</h3><ul className={styles.menu}>{units.map(u=>{const line=items.find(l=>l.unitId===u.id),max=pickupQuantityLimit(u.availableQuantity);return <li key={u.id}><div><strong>{u.name} · {u.unitLabel}</strong><small>{money(u.priceMinor,detail.storefront.currencyCode)} · {pickupAvailabilityLabel(u.availableQuantity)}</small></div><label className={styles.field}>Quantity<input aria-label={"Delivery quantity for "+u.name} type="number" min={0} max={max} value={line?.quantity??0} disabled={busy||!!pending||!max} onChange={e=>change(u,Number(e.target.value))}/></label></li>;})}</ul>
 <strong>Listed subtotal: {money(subtotal,detail.storefront.currencyCode)}</strong><label className={styles.field}>Destination community<input value={locality} maxLength={80} disabled={busy||!!pending} onChange={e=>{setLocality(e.target.value);setConsent(false);}} placeholder="e.g. Madina"/></label>
 <label><input type="checkbox" checked={consent} disabled={busy||!!pending} onChange={e=>setConsent(e.target.checked)}/> Share this community with the merchant for a delivery estimate. Do not enter a street address or phone number.</label>
 <button className={styles.primary} disabled={busy||!!pending||!valid} onClick={submit}>Request delivery quotation</button></>:null}
 {pending?<section className={styles.card} aria-label="Unconfirmed delivery quotation"><p>Reference {pending.clientRequestId.slice(0,8)}. Check the original quotation. No automatic retry or saved destination.</p><div className={styles.actions}><button className={styles.secondary} disabled={busy} onClick={recover}>Check original quotation</button><button className={styles.secondary} disabled={busy} onClick={discard}>Clear lookup reference</button></div></section>:null}
 <div className={styles.actions}><button className={styles.secondary} disabled={busy} onClick={()=>void run(refresh)}>Refresh quotations</button>{detail?<button className={styles.secondary} disabled={busy||!!pending} onClick={()=>onRefreshStock(detail.storefront.id)}>Refresh delivery stock</button>:null}</div>
 {quotes.length?<div className={styles.grid}>{quotes.map(q=><article className={styles.card} key={q.id}><h3>{q.storefrontName}</h3><strong>{labels[q.state]}</strong><small>{q.destinationLocality} · expires {new Date(q.expiresAt).toLocaleString()}</small><ul>{q.lines.map(l=><li key={l.unitId}>{l.name} × {l.quantity}</li>)}</ul><span>Listed subtotal: {money(q.listedSubtotalMinor,q.currencyCode)}</span>{q.deliveryMinor!==null&&q.estimatedSubtotalWithDeliveryMinor!==null?<><span>Estimated delivery fee: {money(q.deliveryMinor,q.currencyCode)}</span><strong>Estimated subtotal with delivery: {money(q.estimatedSubtotalWithDeliveryMinor,q.currencyCode)}</strong><small>Not a final payable total. Stock and final order must be confirmed separately.</small></>:null}{consumed.includes(q.id)?<small>Delivery order request created. Manage it in the order requests section.</small>:["REQUESTED","QUOTED"].includes(q.state)?<button className={styles.secondary} disabled={busy} onClick={()=>cancel(q)}>Cancel quotation</button>:null}</article>)}</div>:verified?<p>No delivery quotations yet.</p>:null}
 {error?<p role="alert" className={styles.notice}>{error}</p>:null}{notice?<p role="status" className={styles.notice}>{notice}</p>:null}</section><DeliveryOrderPanel session={session} quotes={quotes} onRefreshStock={onRefreshStock} onConsumed={setConsumed}/></>;
}
