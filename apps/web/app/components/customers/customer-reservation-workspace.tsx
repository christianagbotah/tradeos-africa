"use client";
import {useEffect,useRef,useState,type FormEvent} from "react";
import Link from "next/link";
import {formatMoneyInput} from "@tradeos/contracts";
import {useWorkspace} from "../workspace/use-workspace";
import type {CatalogItem} from "../../../lib/catalog-read-model";
import {useApiFetch} from "../../../lib/use-api-fetch";
import {getOfflineQueue} from "../../../lib/offline-sync";
import {Button} from "../ui/button";
import {StatePanel} from "../ui/state-panel";
import {salonActorMatches,type SalonActor} from "../../../lib/salon-workspace-model";
import {parsePickupQuantity,pickupAmount,verifyQuote,verifyReservations,reservationKey,decodeReservation,saveReservation,clearReservation,confirmReservation,type Quote,type Command} from "../../../lib/customer-reservation-model";
import styles from "../operations/salon-workspace.module.css";
export function CustomerReservationWorkspace(){
 const {session,account,role,businessContext,queue,contextBusy,customers,catalog,refreshInventory,refreshCustomers}=useWorkspace();
 if(!session||!account||contextBusy||businessContext?.business.id!==session.businessId)return <StatePanel variant="loading" title="Loading stock reservations"/>;
 if(!["OWNER","ADMIN"].includes(role))return <StatePanel variant="error" title="Reservation approval access required"/>;
 const branch=businessContext.branches.find(b=>b.id===session.branchId&&b.active);if(!branch)return <StatePanel variant="error" title="Active branch required"/>;
 const actor={businessId:session.businessId,branchId:session.branchId,staffId:session.staffId,clientId:session.clientId,role};
 return <Panel key={reservationKey(account.id,actor)} actor={actor} accountId={account.id} currency={session.currencyCode} branch={branch.name} zone={branch.timezone} online={queue.online} customers={customers} catalog={catalog} refreshBalances={()=>{void refreshInventory();void refreshCustomers();}}/>;
}
function Panel({actor,accountId,currency,branch,zone,online,customers,catalog,refreshBalances}:{actor:SalonActor;accountId:string;currency:string;branch:string;zone:string;online:boolean;customers:readonly {id:string;name:string;active:boolean}[];catalog:readonly CatalogItem[];refreshBalances:()=>void}){
 const [customerId,setCustomerId]=useState(""),[itemId,setItemId]=useState(""),[quantity,setQuantity]=useState(""),[note,setNote]=useState(""),[quote,setQuote]=useState<Quote|null>(null);
 const [selectedId,setSelectedId]=useState(""),[pickupQty,setPickupQty]=useState(""),[pickupNote,setPickupNote]=useState(""),[method,setMethod]=useState<"CASH"|"CUSTOMER_CREDIT">("CUSTOMER_CREDIT"),[pickupQuote,setPickupQuote]=useState<Quote|null>(null),[confirmed,setConfirmed]=useState(false);
 const [pending,setPending]=useState<Command|null>(null),[ready,setReady]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[recoveryError,setRecoveryError]=useState<string|null>(null),[notice,setNotice]=useState<string|null>(null);
 const key=reservationKey(accountId,actor),endpoint="/v1/customers/stock-reservations",scope="?businessId="+encodeURIComponent(actor.businessId)+"&branchId="+encodeURIComponent(actor.branchId),locked=useRef(false),mounted=useRef(true);
 const source=useApiFetch<unknown>(online?endpoint+scope:null);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(()=>{try{setPending(decodeReservation(window.sessionStorage.getItem(key),key));setReady(true);}catch(e){setRecoveryError(e instanceof Error?e.message:"Reservation recovery unavailable.");}},[key]);
 let data:ReturnType<typeof verifyReservations>|null=null,verifyError:string|null=null;
 try{if(online&&!source.loading&&!source.error&&source.data)data=verifyReservations(source.data,actor,currency);}catch(e){verifyError=e instanceof Error?e.message:"Reservation evidence unavailable.";}
 const selected=data?.reservations.find(r=>r.reservationId===selectedId),disabled=!online||!data||!ready||Boolean(recoveryError)||busy||Boolean(pending);
 const n=parsePickupQuantity(quantity),p=parsePickupQuantity(pickupQty),money=(v:number)=>currency+" "+(formatMoneyInput(v,currency)??"Unavailable"),date=(s:string)=>new Intl.DateTimeFormat("en-GH",{timeZone:zone,dateStyle:"medium",timeStyle:"short"}).format(new Date(s));
 const itemName=(id:string)=>catalog.find(i=>i.id===id)?.name??id,customerName=(id:string)=>customers.find(c=>c.id===id)?.name??id;
 const eligible=catalog.filter(i=>i.active&&i.kind==="PRODUCT"&&i.trackStock&&i.units.some(u=>u.code===i.stockUnitCode&&u.canSell&&u.defaultSalePriceMinor!==null&&u.defaultSalePriceMinor>0));
 const quoteValid=Boolean(quote&&quote.customerId===customerId&&quote.itemId===itemId),pickupValid=Boolean(pickupQuote&&selected&&pickupQuote.customerId===selected.customerId&&pickupQuote.itemId===selected.itemId&&pickupQuote.unitCode===selected.unitCode);
 const amount=p!==null&&pickupQuote&&pickupValid?pickupAmount(p,pickupQuote.unitMinor):null;
 async function getQuote(forPickup:boolean){
  if(disabled||locked.current)return;const cid=forPickup?selected?.customerId:customerId,iid=forPickup?selected?.itemId:itemId;if(!cid||!iid)return;
  locked.current=true;setBusy(true);setError(null);setConfirmed(false);if(forPickup)setPickupQuote(null);else setQuote(null);
  try{const client=getOfflineQueue(),current=()=>mounted.current&&salonActorMatches(actor,client.sessions.load());if(!current())throw Error("Workspace changed.");
   const r=await client.authenticatedFetch(endpoint+"/quote"+scope,{method:"POST",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify({customerId:cid,itemId:iid})});const payload:unknown=await r.json();if(!current())return;if(!r.ok)throw Error("Current price and availability could not be verified.");
   const q=verifyQuote(payload,actor,currency,cid,iid);if(forPickup)setPickupQuote(q);else setQuote(q);
  }catch(e){if(mounted.current)setError(e instanceof Error?e.message:"Quote unavailable.");}finally{locked.current=false;if(mounted.current)setBusy(false);}
 }
 async function send(c:Command){
  if(!online||!ready||recoveryError||locked.current)return;locked.current=true;setBusy(true);setError(null);setNotice(null);
  try{const client=getOfflineQueue(),current=()=>mounted.current&&salonActorMatches(actor,client.sessions.load());if(!current())throw Error("Workspace changed.");
   saveReservation(window.sessionStorage,key,c);setPending(c);
   const body=c.kind==="RESERVE"?{reservationId:c.reservationId,customerId:c.customerId,itemId:c.itemId,quantity:c.quantity,expectedUnitMinor:c.expectedUnitMinor,note:c.note}:{kind:c.kind,commandId:c.commandId,quantity:c.quantity,expectedUnitMinor:c.expectedUnitMinor,paymentMethod:c.paymentMethod,note:c.note,...(c.kind==="PICKUP"?{physicalConfirmed:true}:{})};
   const response=await client.authenticatedFetch(endpoint+(c.kind==="RESERVE"?"":"/"+encodeURIComponent(c.reservationId)+"/events")+scope,{method:"POST",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});if(!current())return;
   if(!response.ok){const b=await response.json().catch(()=>null) as {error?:string;message?:string}|null;if(!current())return;
    if([400,404,409].includes(response.status)&&["INVALID_SCOPE","INVALID_RESERVATION","BRANCH_NOT_FOUND","RESERVATION_CONFLICT","RESERVATION_NOT_FOUND","RESERVATION_LIMIT","COMMAND_CONFLICT","CUSTOMER_UNAVAILABLE","ITEM_UNAVAILABLE","PRICE_CHANGED","INSUFFICIENT_STOCK","CUSTOMER_CREDIT_NOT_ENABLED","CUSTOMER_CREDIT_LIMIT_EXCEEDED","SALE_PRICE_CHANGED_REVIEW_REQUIRED"].includes(b?.error??"")){clearReservation(window.sessionStorage,key,c);setPending(null);setError(b?.message??"Reservation change rejected.");setQuote(null);setPickupQuote(null);setConfirmed(false);source.refetch();return;}
    throw Error("Reservation confirmation unavailable. Retry the original request.");
   }
   const payload:unknown=await response.json();if(!current())return;const result=confirmReservation(payload,c,actor,currency);clearReservation(window.sessionStorage,key,c);setPending(null);setSelectedId(result.reservation.reservationId);setNotice(result.replayed?"Previous reservation change confirmed.":c.kind==="RESERVE"?"Stock reserved.":c.kind==="PICKUP"?"Pickup and sale recorded.":"Remaining stock released.");setQuantity("");setNote("");setPickupQty("");setPickupNote("");setQuote(null);setPickupQuote(null);setConfirmed(false);source.refetch();refreshBalances();
  }catch(e){if(mounted.current)setError(e instanceof Error?e.message:"Reservation unavailable.");}finally{locked.current=false;if(mounted.current)setBusy(false);}
 }
 function reserve(e:FormEvent){e.preventDefault();if(disabled||!quote||!quoteValid||n===null||n>quote.available||!note.trim())return;void send({kind:"RESERVE",reservationId:crypto.randomUUID(),customerId,itemId,quantity:n,expectedUnitMinor:quote.unitMinor,note:note.trim()});}
 function collect(e:FormEvent){e.preventDefault();if(disabled||!selected||!pickupQuote||!pickupValid||p===null||p>selected.remaining||amount===null||!confirmed||!pickupNote.trim())return;void send({kind:"PICKUP",reservationId:selected.reservationId,commandId:crypto.randomUUID(),quantity:p,expectedUnitMinor:pickupQuote.unitMinor,paymentMethod:method,note:pickupNote.trim(),physicalConfirmed:true});}
 function cancel(){if(disabled||!selected||selected.remaining<=0||!pickupNote.trim())return;void send({kind:"CANCEL",reservationId:selected.reservationId,commandId:crypto.randomUUID(),quantity:selected.remaining,expectedUnitMinor:null,paymentMethod:null,note:pickupNote.trim()});}
 return <section className={styles.shell}>
  <header className={styles.header}><div><p className={styles.eyebrow}>CUSTOMERS · {branch}</p><h1>Stock reservations &amp; pickups</h1><p className={styles.muted}>Hold tracked products for a customer and record actual collections in parts. A hold is not a sale or payment.</p></div><div className={styles.actions}><Link href="/customers/advances">Customer advances</Link><Button variant="outline" disabled={!online||busy} onClick={()=>{setQuote(null);setPickupQuote(null);setConfirmed(false);source.refetch();}}>Refresh</Button></div></header>
  {!online?<p className={styles.warning}>Offline — reconnect before changing reservations.</p>:null}{error||recoveryError||verifyError?<p role="alert" className={styles.warning}>{error??recoveryError??verifyError}</p>:null}{notice?<p role="status" className={styles.success}>{notice}</p>:null}
  {pending?<div className={styles.panel}><strong>Unconfirmed reservation change</strong><p>Retry the saved request. Do not collect stock or cash again.</p><Button variant="primary" disabled={!online||busy} onClick={()=>void send(pending)}>Retry same reservation change</Button></div>:null}
  {source.loading&&online?<StatePanel variant="loading" title="Loading reservations"/>:null}{source.error?<StatePanel variant="error" title="Reservations unavailable" text={source.error} actionLabel="Retry" onAction={source.refetch}/>:null}
  <form className={styles.panel} onSubmit={reserve}><h2>Reserve stock</h2><fieldset disabled={disabled}><div className={styles.fields}>
   <label>Customer<select aria-label="Reservation customer" required value={customerId} onChange={e=>{setCustomerId(e.target.value);setQuote(null);}}><option value="">Select customer</option>{customers.filter(c=>c.active).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
   <label>Product<select aria-label="Reservation product" required value={itemId} onChange={e=>{setItemId(e.target.value);setQuote(null);}}><option value="">Select tracked product</option>{eligible.map(i=><option key={i.id} value={i.id}>{i.name} · {i.stockUnitCode}</option>)}</select></label>
   <label>Quantity in base stock unit<input aria-label="Reservation quantity" inputMode="decimal" required value={quantity} onChange={e=>setQuantity(e.target.value)}/></label><label>Reservation note<input aria-label="Reservation note" required maxLength={250} value={note} onChange={e=>setNote(e.target.value)}/></label>
  </div><Button variant="outline" disabled={disabled||!customerId||!itemId} onClick={()=>void getQuote(false)}>Check price and stock</Button>{quote&&quoteValid?<p>{quote.available} {quote.unitCode} unreserved · {money(quote.unitMinor)} per unit. Price will be reviewed at pickup.</p>:null}
  <Button variant="primary" type="submit" disabled={disabled||!quoteValid||!quote||n===null||n>quote.available||!note.trim()}>Reserve stock</Button></fieldset></form>
  {data?<div className={styles.panel}><h2>Active and recent reservations</h2>{data.hasMore?<p>Latest 100 records, active holds first.</p>:null}<div className={styles.grid}>{data.reservations.map(r=><article className={styles.card} key={r.reservationId}><strong>{customerName(r.customerId)} · {itemName(r.itemId)}</strong><p>{r.remaining} {r.unitCode} held · {r.picked} collected · {r.cancelled} cancelled</p><p>Original quotation: {money(r.quotedUnitMinor)} per {r.unitCode}</p><Button variant="outline" disabled={disabled} onClick={()=>{setSelectedId(r.reservationId);setPickupQuote(null);setPickupQty("");setPickupNote("");setConfirmed(false);}}>View reservation</Button></article>)}</div></div>:null}
  {selected?<div className={styles.panel}><h2>{customerName(selected.customerId)} · {itemName(selected.itemId)}</h2><p>{selected.remaining} {selected.unitCode} still held · {selected.picked} collected</p>
  {selected.remaining>0?<form onSubmit={collect}><fieldset disabled={disabled}><Button variant="outline" disabled={disabled} onClick={()=>void getQuote(true)}>Review current pickup price</Button>{pickupQuote&&pickupValid?<p>Original {money(selected.quotedUnitMinor)} → current {money(pickupQuote.unitMinor)} per unit. {pickupQuote.unitMinor!==selected.quotedUnitMinor?"Price changed — confirm the new amount.":"Price unchanged."}</p>:null}
   <div className={styles.fields}><label>Collected quantity<input aria-label="Collected quantity" inputMode="decimal" value={pickupQty} onChange={e=>{setPickupQty(e.target.value);setConfirmed(false);}}/></label>
   <label>Payment<select aria-label="Pickup payment" value={method} onChange={e=>{setMethod(e.target.value as typeof method);setConfirmed(false);}}><option value="CUSTOMER_CREDIT">Customer credit (approved limit required)</option><option value="CASH">Cash physically received</option></select></label>
   <label>Pickup or cancellation note<input aria-label="Pickup note" maxLength={250} value={pickupNote} onChange={e=>{setPickupNote(e.target.value);setConfirmed(false);}}/></label></div>
   {amount!==null?<p>Pickup sale total: {money(amount)}</p>:null}<label style={{display:"flex",alignItems:"center",gap:8}}><input type="checkbox" style={{width:20,minHeight:20}} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>{method==="CASH"?"I confirm the exact displayed cash was received and goods handed over.":"I confirm the goods were handed over on approved customer credit at the displayed price."}</label>
   <p className={styles.muted}>For an existing customer advance, post the actual pickup on approved credit, then apply the advance to that sale from Customer advances. The hold itself does not spend the deposit.</p>
   <div className={styles.actions}><Button variant="primary" type="submit" disabled={disabled||!pickupValid||p===null||p>selected.remaining||amount===null||!confirmed||!pickupNote.trim()}>Record pickup sale</Button><Button variant="outline" disabled={disabled||!pickupNote.trim()} onClick={cancel}>Cancel remaining hold</Button></div>
  </fieldset></form>:null}</div>:null}
  {data?<div className={styles.panel}><h2>Collection and cancellation history</h2>{data.hasOlderEvents?<p>Latest 100 events shown.</p>:null}{data.events.map(e=><article className={styles.card} key={e.eventId}><strong>{e.kind==="PICKUP"?"Pickup sale":"Hold released"} · {e.quantity}</strong><p>{date(e.occurredAt)} · {e.note}</p>{e.saleId?<p>{money(e.amountMinor)} · {e.paymentMethod} · Sale {e.saleId.slice(0,8)}</p>:null}</article>)}</div>:null}
 </section>;
}
