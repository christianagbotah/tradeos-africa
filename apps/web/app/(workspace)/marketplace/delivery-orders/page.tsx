"use client";
import {useRef,useState} from "react";
import Link from "next/link";
import {isDeliveryOrder,type DeliveryOrderCapabilities,type DeliveryOrderRequest,type DeliveryOrderRequestList,type DeliveryOrderRequestResponse} from "@tradeos/contracts";
import {useWorkspace} from "../../../components/workspace/use-workspace";
import {useApiFetch} from "../../../../lib/use-api-fetch";
import {getOfflineQueue} from "../../../../lib/offline-sync";
import {readApiErrorMessage} from "../../../../lib/auth-fetch";
import styles from "../../../near-me/near-me.module.css";
const path="/v1/marketplace/merchant/delivery-order-requests";
const money=(n:number,c:string)=>(c==="GHS"?"₵":c+" ")+(n/100).toLocaleString("en-GH",{minimumFractionDigits:2,maximumFractionDigits:2});
const label={REQUESTED:"Awaiting review",CANCELLED:"Cancelled by customer",DECLINED:"Declined",EXPIRED:"Expired"} as const;
export default function MerchantDeliveryOrders(){
 const {session,role}=useWorkspace();
 if(!session||role!=="OWNER")return <p role="alert">Business owner access required.</p>;
 return <Inbox key={[session.businessId,session.branchId,session.staffId,session.clientId].join(":")}/>;
}
function Inbox(){
 const {session,role,queue}=useWorkspace();
 const scope=session?"?businessId="+encodeURIComponent(session.businessId)+"&branchId="+encodeURIComponent(session.branchId):"";
 const caps=useApiFetch<DeliveryOrderCapabilities>(queue.online?"/v1/marketplace/delivery-order-capabilities":null);
 const enabled=caps.data?.deliveryOrderRequestsEnabled===true&&caps.data.finalTotalConfirmed===false&&caps.data.dispatchEnabled===false&&caps.data.paymentEnabled===false;
 const resource=useApiFetch<DeliveryOrderRequestList>(session&&queue.online&&enabled?path+scope:null);
 const [selected,setSelected]=useState<DeliveryOrderRequest|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState(""),[refreshRequired,setRefreshRequired]=useState(false);
 const lock=useRef(false);
 const orders=resource.data?.orders,verified=Array.isArray(orders)&&orders.every(isDeliveryOrder);
 function refresh(){setSelected(null);setError("");setNotice("");setRefreshRequired(false);caps.refetch();resource.refetch();}
 async function decline(){
  if(!session||role!=="OWNER"||!queue.online||!enabled||!verified||!selected||lock.current||refreshRequired)return;
  const current=getOfflineQueue().sessions.load();
  if(!current||current.businessId!==session.businessId||current.branchId!==session.branchId||current.staffId!==session.staffId||current.clientId!==session.clientId||current.role!=="OWNER"){setError("Workspace changed. Refresh before continuing.");setRefreshRequired(true);return;}
  const order=selected;lock.current=true;setBusy(true);setError("");setNotice("");
  try{
   const response=await getOfflineQueue().authenticatedFetch(path+"/"+encodeURIComponent(order.id)+"/decline"+scope,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({expectedRevision:order.revision})});
   if(!response.ok)throw Error(await readApiErrorMessage(response));
   const data=await response.json() as DeliveryOrderRequestResponse;
   if(!isDeliveryOrder(data.order)||data.order.id!==order.id||data.order.state!=="DECLINED"||data.order.revision!==order.revision+1||data.order.stockReserved)throw Error("Decline acknowledgement not verified.");
   resource.setData(old=>old?{orders:old.orders.map(o=>o.id===data.order.id?data.order:o)}:old);setSelected(null);setNotice("Request declined. Temporary stock hold released.");resource.refetch();
  }catch(e){setError((e instanceof Error?e.message:"Request not verified.")+" Refresh before continuing.");setRefreshRequired(true);}
  finally{lock.current=false;setBusy(false);}
 }
 return <main className={styles.page}><div><Link href="/marketplace">← Online storefront</Link><h1>Delivery order requests</h1><p className={styles.notice}>Customers have accepted estimates and requested temporary inventory holds. Final merchant pricing, delivery confirmation, rider assignment and payment are not enabled.</p></div>
 <button className={styles.secondary} disabled={busy||!queue.online||resource.loading} onClick={refresh}>Refresh delivery order inbox</button>
 {!queue.online?<p>Connect to review current orders.</p>:caps.loading?<p role="status">Checking availability…</p>:!enabled?<p>Delivery order requests are unavailable in this workspace.</p>:resource.loading?<p role="status">Loading delivery order requests…</p>:resource.error?<p role="alert">{resource.error}</p>:!verified?<p>Order history is not verified.</p>:!orders?.length?<p>No delivery order requests.</p>:<div className={styles.grid}>{orders.map(o=><article className={styles.card} key={o.id}><h2>{o.destinationLocality}</h2><strong>{label[o.state]}</strong><small>Request {o.id.slice(0,8)}</small><ul>{o.lines.map(l=><li key={l.unitId}>{l.name} × {l.quantity}</li>)}</ul><span>Listed subtotal: {money(o.listedSubtotalMinor,o.currencyCode)}</span><span>Estimated delivery fee: {money(o.deliveryMinor,o.currencyCode)}</span><strong>Accepted estimate: {money(o.acceptedEstimateMinor,o.currencyCode)}</strong>{o.stockReserved?<p>Stock held until {new Date(o.expiresAt).toLocaleString()}. Refresh for current status.</p>:<p>No active stock hold.</p>}{o.state==="REQUESTED"?<button className={styles.secondary} disabled={busy||refreshRequired} onClick={()=>{setSelected(o);setError("");setNotice("");}}>Decline delivery request</button>:null}</article>)}</div>}
 {selected&&queue.online?<section className={styles.card} aria-label="Confirm delivery decline"><h2>Decline delivery request?</h2><p>{selected.destinationLocality} · {money(selected.acceptedEstimateMinor,selected.currencyCode)}. This releases its temporary stock hold. No payment or sale was posted.</p><div className={styles.actions}><button className={styles.secondary} disabled={busy} onClick={()=>setSelected(null)}>Keep request</button><button className={styles.primary} disabled={busy||refreshRequired} onClick={()=>void decline()}>Confirm decline</button></div></section>:null}
 {error?<p role="alert" className={styles.notice}>{error}</p>:null}{notice?<p role="status" className={styles.notice}>{notice}</p>:null}</main>;
}
