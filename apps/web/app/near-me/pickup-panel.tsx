"use client";
import {useEffect,useRef,useState,type FormEvent} from "react";
import type {MarketplaceDetailResponse,PickupRequest,PickupRequestInput,PickupRequestList,PickupRequestResponse,PickupRecoveryRecord,PickupRecoveryResponse} from "@tradeos/contracts";
import {parseMarketplaceStockChanges,pickupQuantityLimit,pickupAvailabilityLabel,reconcilePickupQuantities,pickupRecoveryKey,decodePickupRecovery,pickupRetryFresh,pickupMatchesRecovery,type MarketplaceStockChange} from "@tradeos/contracts";
import {generateUuid} from "../../lib/offline-sync";
import styles from "./near-me.module.css";
import {confirmAction} from "../components/ui/action-dialog";
import {DeliveryQuotePanel} from "./delivery-quote-panel";
const path="/v1/marketplace/pickup-requests";
const money=(n:number,c:string)=>(c==="GHS"?"₵":c+" ")+(n/100).toLocaleString("en-GH",{minimumFractionDigits:2,maximumFractionDigits:2});
type Session={userId:string;name:string;accessToken:string};
type CartLine={unitId:string;name:string;unitLabel:string;priceMinor:number;quantity:number;maxQuantity:number};
type Cart={store:MarketplaceDetailResponse["storefront"];items:CartLine[]};
const labels={REQUESTED:"Awaiting merchant",ACKNOWLEDGED:"Acknowledged",DECLINED:"Declined",CANCELLED:"Cancelled",EXPIRED:"Expired",COMPLETED:"Collected"} as const;
class ListingChanged extends Error{}
class StockChanged extends Error{constructor(readonly changes:MarketplaceStockChange[]){super("Stock changed. Review the updated cart before submitting again.");}}
async function request<T>(url:string,method:string,body?:unknown,session?:Session):Promise<T>{
 const r=await fetch(url,{method,cache:"no-store",credentials:"omit",headers:{"Content-Type":"application/json",...(session?{Authorization:"Bearer "+session.accessToken}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
 const data=await r.json().catch(()=>({}));if(r.status===409&&data.error==="MARKETPLACE_STOCK_CHANGED"){const changes=parseMarketplaceStockChanges(data.stockChanges);if(changes.length)throw new StockChanged(changes);}if(r.status===409&&data.error==="MARKETPLACE_LISTING_CHANGED")throw new ListingChanged("Shop prices or availability changed. No request was created. Review the refreshed menu and add your items again.");if(!r.ok)throw Error(r.status===401?"Sign in again to continue.":data.message??"Request unavailable. Refresh and review.");
 return data as T;
}
export function PickupPanel({detail,onRefreshStock}:{detail:MarketplaceDetailResponse|null;onRefreshStock:(storeId:string)=>void}){
 const [quoteEnabled,setQuoteEnabled]=useState(false);
 const [enabled,setEnabled]=useState(false),[session,setSession]=useState<Session|null>(null),[register,setRegister]=useState(false);
 const [identifier,setIdentifier]=useState(""),[name,setName]=useState(""),[secret,setSecret]=useState("");
 const [cart,setCart]=useState<Cart|null>(null),[pending,setPending]=useState<(PickupRecoveryRecord&{userId:string})|null>(null);
 const [orders,setOrders]=useState<PickupRequest[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const lock=useRef(false),live=useRef(true);
 const [reviewRequired,setReviewRequired]=useState(false);
 const [journalReady,setJournalReady]=useState(false);
 const [limits,setLimits]=useState<Record<string,number>>({});
 useEffect(()=>{setReviewRequired(false);setLimits({});if(!detail||pending||!cart||cart.store.id!==detail.storefront.id)return;
  const changes=cart.items.map(l=>({unitId:l.unitId,availableQuantity:pickupQuantityLimit(detail.units.find(u=>u.id===l.unitId)?.availableQuantity),reason:"INSUFFICIENT_STOCK" as const}));
  if(changes.some(c=>(cart.items.find(l=>l.unitId===c.unitId)?.quantity??0)>c.availableQuantity))setError("Stock changed. Quantities have been adjusted. Review your cart before submitting.");
  setCart(c=>c?{...c,items:reconcilePickupQuantities(c.items,changes)}:c);
 },[detail]);
 const limit=(u:MarketplaceDetailResponse["units"][number])=>limits[u.id]??pickupQuantityLimit(u.availableQuantity);
 useEffect(()=>{live.current=true;const controller=new AbortController();
  void fetch("/v1/marketplace/pickup-capabilities",{cache:"no-store",credentials:"omit",signal:controller.signal}).then(r=>r.ok?r.json():null).then(d=>{if(live.current)setEnabled(d?.pickupRequestsEnabled===true);}).catch(()=>{});
  void fetch("/v1/marketplace/delivery-quote-capabilities",{cache:"no-store",credentials:"omit",signal:controller.signal}).then(r=>r.ok?r.json():null).then(d=>{if(live.current)setQuoteEnabled(d?.deliveryQuotesEnabled===true&&d?.paymentEnabled===false&&d?.dispatchEnabled===false);}).catch(()=>{});
  return()=>{live.current=false;controller.abort();};
 },[]);
 async function run(fn:()=>Promise<void>){if(lock.current)return;lock.current=true;setBusy(true);setError("");setNotice("");try{await fn();}catch(e){if(live.current)setError(e instanceof Error?e.message:"Request failed");}finally{lock.current=false;if(live.current)setBusy(false);}}
 function saveRecovery(s:Session,record:PickupRecoveryRecord){
  const key=pickupRecoveryKey(s.userId),existing=decodePickupRecovery(localStorage.getItem(key));
  if(existing&&existing.input.clientRequestId!==record.input.clientRequestId)throw Error("Another pending request exists on this browser. Sign in again and check its outcome first.");
  const safe=decodePickupRecovery(JSON.stringify(record));if(!safe)throw Error("Could not validate pickup recovery");
  localStorage.setItem(key,JSON.stringify(safe));
 }
 function clearRecovery(s:Session,record:PickupRecoveryRecord){
  const key=pickupRecoveryKey(s.userId),existing=decodePickupRecovery(localStorage.getItem(key));
  if(existing?.input.clientRequestId===record.input.clientRequestId)localStorage.removeItem(key);
 }
 function checkRecovery(){
  if(!session||!pending||pending.userId!==session.userId)return;
  const record=pending;void run(async()=>{
   const result=await request<PickupRecoveryResponse>(path+"/by-client-request/"+encodeURIComponent(record.input.clientRequestId),"GET",undefined,session);
   if(!live.current)return;
   if(result.request===null){setNotice("No matching request is visible yet. This is not proof that an interrupted submission failed. Check again or explicitly retry the same fresh request.");return;}
   if(!pickupMatchesRecovery(result.request,record))throw Error("Original request response could not be verified. Keep the recovery reference.");
   clearRecovery(session,record);setPending(null);setCart(null);setOrders(old=>[result.request!,...old.filter(r=>r.id!==result.request!.id)]);
   setNotice("Original request recovered: "+labels[result.request.state]+". No new order was placed.");onRefreshStock(record.input.storefrontId);
  });
 }
 function discardRecovery(){
  if(!session||!pending||pending.userId!==session.userId)return;
  const record=pending;void run(async()=>{if(!await confirmAction("Discard the local recovery reference? This does not cancel a submitted order. Check request history first.",{title:"Discard recovery reference",confirmLabel:"Discard reference",danger:true})||!live.current)return;clearRecovery(session,record);setPending(null);setCart(null);setNotice("Local reference discarded. Check your request history before starting a new request.");});
 }
 async function refresh(s:Session){const result=await request<PickupRequestList>(path,"GET",undefined,s);if(live.current)setOrders(result.requests);}
 function signIn(e:FormEvent){e.preventDefault();void run(async()=>{
  const body={password:secret,platform:"WEB",deviceKey:"marketplace-"+generateUuid(),appVersion:"0.0.1",...(register?{displayName:name.trim(),email:identifier.trim()}:{identifier:identifier.trim()})};
  const result=await request<{user:{id:string;displayName:string};session:{accessToken:string}}>("/v1/auth/"+(register?"register":"login"),"POST",body);
  if(!result.user?.id||!result.session?.accessToken)throw Error("Incomplete sign-in");
  if(!live.current)return;
  const s={userId:result.user.id,name:result.user.displayName,accessToken:result.session.accessToken};
  if(pending&&pending.userId!==s.userId){setPending(null);setCart(null);}
  setSession(s);setSecret("");setOrders([]);setJournalReady(false);
  if(!enabled)return;
  try{const stored=decodePickupRecovery(localStorage.getItem(pickupRecoveryKey(s.userId)));if(stored){setPending({...stored,userId:s.userId});setCart(null);setNotice("An interrupted pickup request was recovered locally. Check its original outcome.");}setJournalReady(true);}
  catch{throw Error("Pickup recovery storage could not be read. New orders are disabled until storage is available.");}
  await refresh(s);
 });}
 function add(u:MarketplaceDetailResponse["units"][number]){
  if(!detail||busy||pending||reviewRequired||(session&&!journalReady)||u.kind==="SERVICE"||!detail.storefront.pickup)return;
  if(cart&&cart.items.length&&cart.store.id!==detail.storefront.id){setError("Finish or clear your other shop cart first.");return;}
  const max=limit(u),current=cart?.items.find(l=>l.unitId===u.id)?.quantity??0;
  if(current>=max){setError(max===0?u.name+" is out of stock or availability is unverified.":(max===99?"Maximum 99 per request for ":"Only "+max+" available for ")+u.name+".");return;}
  setError("");setCart(old=>{
   const items=old?.store.id===detail.storefront.id?old.items:[],line=items.find(x=>x.unitId===u.id);
   if(line)return {store:detail.storefront,items:items.map(x=>x.unitId===u.id?{...x,quantity:Math.min(max,x.quantity+1),maxQuantity:max}:x)};
   if(items.length>=20)return old;
   return {store:detail.storefront,items:[...items,{unitId:u.id,name:u.name,unitLabel:u.unitLabel,priceMinor:u.priceMinor,quantity:1,maxQuantity:max}]};
  });
 }
 function changeQuantity(l:CartLine,q:number){if(!Number.isInteger(q)||q<1)return;const max=l.maxQuantity;if(q>max)setError((max===99?"Maximum 99 per request for ":"Only "+max+" available for ")+l.name+". Quantity adjusted.");else setError("");setCart(c=>c?{...c,items:c.items.map(x=>x.unitId===l.unitId?{...x,quantity:Math.min(q,max)}:x).filter(x=>x.quantity>0)}:c);}
 const total=cart?.items.reduce((n,l)=>n+l.quantity*l.priceMinor,0)??0,quantity=cart?.items.reduce((n,l)=>n+l.quantity,0)??0;
 function send(){if(!session||!journalReady||lock.current||pending&&pending.userId!==session.userId)return;
  if(!pending&&(!cart?.items.length||!Number.isSafeInteger(total)||quantity>200))return;
  const input=pending?.input??{storefrontId:cart!.store.id,clientRequestId:generateUuid(),currencyCode:cart!.store.currencyCode,lines:cart!.items.map(l=>({unitId:l.unitId,quantity:l.quantity,expectedPriceMinor:l.priceMinor}))};
  const record:PickupRecoveryRecord=pending??{version:1,createdAt:Date.now(),input};
  if(!pickupRetryFresh(record)){setError("This older submission is lookup-only. Check the original request or discard its reference after checking history.");return;}
  void run(async()=>{saveRecovery(session,record);setPending({...record,userId:session.userId});let result:PickupRequestResponse;try{result=await request<PickupRequestResponse>(path,"POST",input,session);}catch(e){if(e instanceof ListingChanged&&live.current){clearRecovery(session,record);setPending(null);setCart(null);setLimits({});setReviewRequired(true);onRefreshStock(input.storefrontId);throw e;}if(e instanceof StockChanged&&live.current){clearRecovery(session,record);setPending(null);setLimits(old=>({...old,...Object.fromEntries(e.changes.map(x=>[x.unitId,x.availableQuantity]))}));setCart(c=>c?{...c,items:reconcilePickupQuantities(c.items,e.changes)}:c);onRefreshStock(input.storefrontId);throw Error(e.changes.map(x=>{const item=cart?.items.find(l=>l.unitId===x.unitId);return (item?.name??"Item")+": "+(x.availableQuantity?"only "+x.availableQuantity+" available; quantity adjusted":"unavailable; removed from cart");}).join(". ")+". Review your cart and submit again.");}throw e;}if(!live.current)return;if(!pickupMatchesRecovery(result.request,record))throw Error("Submission response could not be verified. Check the original request.");clearRecovery(session,record);setOrders(old=>[result.request,...old.filter(r=>r.id!==result.request.id)]);setPending(null);setCart(null);setNotice(result.request.stockReserved?"Request recorded. Stock held temporarily. Final price and payment not confirmed.":"Original request: "+labels[result.request.state]+". No duplicate order was placed.");onRefreshStock(input.storefrontId);});
 }
 if(!enabled&&!quoteEnabled)return null;
 return <><section className={styles.card} aria-label={enabled?"Pickup requests":"Customer account"}>
 <h2>{enabled?"Pickup requests":"Customer account"}</h2>{reviewRequired&&detail?<button className={styles.secondary} disabled={busy} onClick={()=>onRefreshStock(detail.storefront.id)}>Refresh current prices</button>:null}{enabled?<p className={styles.notice}>Stock is checked and temporarily reserved on submission. Final price and payment are not confirmed.</p>:null}
 {enabled&&detail?.storefront.pickup?<div className={styles.menu}>{detail.units.filter(u=>u.kind!=="SERVICE").map(u=><div className={styles.actions} key={u.id}><span>{u.name} · {u.unitLabel} · {pickupAvailabilityLabel(u.availableQuantity==null?null:limit(u))}</span><button className={styles.secondary} disabled={busy||!!pending||reviewRequired||!!session&&!journalReady||limit(u)===0} onClick={()=>add(u)}>Add {u.name}</button></div>)}</div>:null}
 {enabled&&cart&&cart.items.length>0?<><h3>{cart.store.name} · Cart</h3><ul className={styles.menu}>{cart.items.map(l=><li key={l.unitId}><div><strong>{l.name} · {l.unitLabel}</strong><label>Quantity <input aria-label={"Quantity for "+l.name} type="number" min={1} max={l.maxQuantity} value={l.quantity} disabled={busy||!!pending} onChange={e=>changeQuantity(l,Number(e.target.value))}/></label></div><div><strong>{money(l.quantity*l.priceMinor,cart.store.currencyCode)}</strong><button className={styles.secondary} disabled={busy||!!pending} onClick={()=>setCart(c=>c?{...c,items:c.items.filter(x=>x.unitId!==l.unitId)}:c)}>Remove</button></div></li>)}</ul>
 <strong>Listed subtotal: {money(total,cart.store.currencyCode)}</strong>
 <div className={styles.actions}><button className={styles.secondary} disabled={busy||!!pending||detail?.storefront.id!==cart.store.id} onClick={()=>onRefreshStock(cart.store.id)}>Refresh stock</button><button className={styles.secondary} disabled={busy||!!pending} onClick={()=>setCart(null)}>Clear cart</button><button className={styles.primary} disabled={busy||!session||!journalReady||!!pending&&!pickupRetryFresh(pending)||quantity>200||!Number.isSafeInteger(total)} onClick={send}>{pending?"Retry same request":"Send pickup request"}</button></div>
 </>:null}
 {enabled&&session&&pending?<section className={styles.card} aria-label="Interrupted pickup request"><h3>Check interrupted request</h3><p>Reference {pending.input.clientRequestId.slice(0,8)} · {new Date(pending.createdAt).toLocaleString()} · {money(pending.input.lines.reduce((n,l)=>n+l.quantity*l.expectedPriceMinor,0),pending.input.currencyCode)}. No automatic retry occurs.</p><div className={styles.actions}><button className={styles.primary} disabled={busy} onClick={checkRecovery}>Check original request</button>{!cart?<button className={styles.secondary} disabled={busy||!journalReady||!pickupRetryFresh(pending)} onClick={send}>Retry same request</button>:null}<button className={styles.secondary} disabled={busy} onClick={discardRecovery}>Discard local reference</button></div>{!pickupRetryFresh(pending)?<p>Older request: check status only. Do not recreate it automatically.</p>:null}</section>:null}
 {!session?<form className={styles.card} onSubmit={signIn}><h3>{register?"Create customer account":"Customer sign in"}</h3><p>No business membership required.</p>
 {register?<label className={styles.field}>Name<input required maxLength={100} value={name} onChange={e=>setName(e.target.value)} autoComplete="name"/></label>:null}
 <label className={styles.field}>{register?"Email":"Email or phone"}<input required type={register?"email":"text"} value={identifier} onChange={e=>setIdentifier(e.target.value)} autoComplete="username"/></label>
 <label className={styles.field}>Password<input required type="password" minLength={register?8:1} value={secret} onChange={e=>setSecret(e.target.value)} autoComplete={register?"new-password":"current-password"}/></label>
 <button className={styles.primary} disabled={busy}>{register?"Create account":"Sign in"}</button><button className={styles.secondary} disabled={busy} type="button" onClick={()=>{setRegister(!register);setSecret("");}}>{register?"Already have an account?":"Create a customer account"}</button></form>:<>
 <div className={styles.actions}><strong>{session.name}</strong>{enabled?<button className={styles.secondary} disabled={busy} onClick={()=>void run(()=>refresh(session))}>Refresh requests</button>:null}
 <button className={styles.secondary} disabled={busy} onClick={()=>void run(async()=>{try{await request("/v1/auth/logout","POST",{},session);}finally{setSession(null);setJournalReady(false);setRegister(false);setOrders([]);setSecret("");setIdentifier("");setName("");setCart(null);setPending(null);setLimits({});setReviewRequired(false);setNotice("Signed out. Check your request history after signing in again; signing out does not cancel submitted requests.");}})}>Sign out / sign in again</button></div>
 {enabled?(orders.length?<div className={styles.grid}>{orders.map(r=><article key={r.id} className={styles.card}><strong>{r.storefrontName}</strong><span>{labels[r.state]} · {money(r.subtotalMinor,r.currencyCode)}</span><small>Request {r.id.slice(0,8)}{r.state==="COMPLETED"?" · Collected":" · expires "+new Date(r.expiresAt).toLocaleString()}</small>{r.collection?<p>Merchant recorded cash collection of {money(r.collection.amountMinor,r.currencyCode)} on {new Date(r.collection.receivedAt).toLocaleString()}.</p>:null}{r.stockReserved&&r.stockHoldExpiresAt?<p>Stock held until {new Date(r.stockHoldExpiresAt).toLocaleString()}. Final price and payment not confirmed.</p>:r.stockHoldExpiresAt&&r.state!=="COMPLETED"?<p>Stock hold ended.</p>:null}<ul>{r.lines.map(l=><li key={l.unitId}>{l.name} × {l.quantity}</li>)}</ul>
 {["REQUESTED","ACKNOWLEDGED"].includes(r.state)?<button className={styles.secondary} disabled={busy} onClick={()=>void run(async()=>{const data=await request<PickupRequestResponse>(path+"/"+r.id+"/cancel","POST",{expectedRevision:r.revision},session);setOrders(old=>old.map(x=>x.id===r.id?data.request:x));onRefreshStock(r.storefrontId);})}>Cancel request</button>:null}</article>)}</div>:<p>No pickup requests yet.</p>):null}</>}
 {error?<p role="alert" className={styles.notice}>{error}</p>:null}{notice?<p role="status" className={styles.notice}>{notice}</p>:null}
 </section>{quoteEnabled?<DeliveryQuotePanel detail={detail} session={session} onRefreshStock={onRefreshStock}/>:null}</>;
}
