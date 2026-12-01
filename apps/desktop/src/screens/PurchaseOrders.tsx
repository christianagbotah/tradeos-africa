import {useEffect,useRef,useState} from "react";
import type {DesktopRuntime,DesktopReadyState} from "../lib/desktop-runtime.js";
import {canReadPurchaseOrders,type OrderSummary,type PurchaseOrder} from "../lib/purchase-order-directory.js";
import {fmtMoneyMinor} from "../lib/format.js";
import {AccessState} from "../components/AccessState.js";
import {IconRefresh,IconSearch} from "../components/icons.js";
type Props={runtime:DesktopRuntime|null;ready:DesktopReadyState|null;online:boolean;demoMode:boolean;onSignIn:()=>void};
export function PurchaseOrders({runtime,ready,online,demoMode,onSignIn}:Props){
 if(demoMode)return <div className="dsk-screen"><h1>Purchase orders</h1><p>Sign in to retrieve real supplier orders. No sample orders are shown.</p></div>;
 if(!runtime||!ready)return <AccessState kind="sign-in-required" onSignIn={onSignIn}/>;
 if(!canReadPurchaseOrders(ready.membership.role))return <div className="dsk-screen"><h1>Purchase orders</h1><p>Your current role cannot view procurement.</p></div>;
 if(!online)return <div className="dsk-screen"><h1>Purchase orders</h1><p>Connect online to verify current delivery and financial evidence.</p></div>;
 return <Directory runtime={runtime} ready={ready}/>;
}
function Directory({runtime,ready}:{runtime:DesktopRuntime;ready:DesktopReadyState}){
 const scope={businessId:ready.business.id,branchId:ready.branch.id,currencyCode:ready.business.currencyCode};
 const actor={userId:ready.user.id,businessId:scope.businessId,role:ready.membership.role,staffId:ready.membership.staffId};
 const key=JSON.stringify([actor.userId,scope.businessId,scope.branchId,actor.role,actor.staffId]);
 const current=()=>{const r=runtime.getCurrentReadyState();return !!r&&JSON.stringify([r.user.id,r.business.id,r.branch.id,r.membership.role,r.membership.staffId])===key;};
 const [rows,setRows]=useState<OrderSummary[]|null>(null),[detail,setDetail]=useState<PurchaseOrder|null>(null),[query,setQuery]=useState(""),[status,setStatus]=useState("ALL"),[revision,setRevision]=useState(0),[loading,setLoading]=useState(false),[detailLoading,setDetailLoading]=useState(false),[error,setError]=useState("");
 const listSeq=useRef(0),detailSeq=useRef(0);
 useEffect(()=>{
  const n=++listSeq.current;setRows(null);setLoading(true);setError("");
  void runtime.api.getPurchaseOrders(actor,scope).then(r=>{if(n===listSeq.current&&current())setRows(r);}).catch(()=>{if(n===listSeq.current)setError("Purchase orders could not be verified. Refresh to try again.");}).finally(()=>{if(n===listSeq.current)setLoading(false);});
  return()=>{++listSeq.current;};
 },[runtime,key,revision]);
 useEffect(()=>()=>{++detailSeq.current;},[]);
 async function open(id:string){
  const n=++detailSeq.current;setDetail(null);setDetailLoading(true);setError("");
  try{const result=await runtime.api.getPurchaseOrder(actor,scope,id);if(n===detailSeq.current&&current())setDetail(result);}
  catch{if(n===detailSeq.current)setError("Delivery evidence could not be reconciled. Refresh the order.");}
  finally{if(n===detailSeq.current)setDetailLoading(false);}
 }
 function refresh(){++detailSeq.current;setDetail(null);setDetailLoading(false);setRevision(n=>n+1);}
 const filtered=(rows??[]).filter(r=>(status==="ALL"||r.status===status)&&(r.orderNumber+" "+r.supplierName).toLowerCase().includes(query.trim().toLowerCase()));
 const money=(n:number)=>fmtMoneyMinor(n,scope.currencyCode);
 return <div className="dsk-screen">
 <div className="dsk-screen__head"><div><div className="dsk-screen__eyebrow">{ready.branch.name} · Procurement</div><h1 className="dsk-screen__title">Purchase orders</h1><p className="dsk-screen__subtitle">Review supplier orders and posted delivery evidence. This view does not receive stock or create liabilities.</p></div><button type="button" className="dsk-btn dsk-btn--outline" disabled={loading} onClick={refresh}><IconRefresh width={16} height={16}/>Refresh</button></div>
 <div className="dsk-cmdbar"><div className="dsk-cmdbar__search"><IconSearch className="dsk-cmdbar__search-icon"/><input type="search" className="dsk-cmdbar__search-input" aria-label="Search purchase orders" placeholder="Order number or supplier" value={query} onChange={e=>setQuery(e.target.value)} maxLength={160}/></div><label>Status <select value={status} onChange={e=>setStatus(e.target.value)}><option value="ALL">All</option><option value="DRAFT">Draft</option><option value="ISSUED">Issued</option><option value="CANCELLED">Cancelled</option></select></label></div>
 {error&&<p role="alert">{error}</p>}{detailLoading&&<p role="status">Verifying order and posted deliveries…</p>}
 {detail&&<section className="dsk-card"><div className="dsk-card__head"><div><h3>{detail.orderNumber} · {detail.supplierName}</h3><p>{detail.status} · {detail.fulfillmentStatus.replaceAll("_"," ")} · Expected: {detail.expectedDeliveryDate??"Not specified"}</p></div><button type="button" className="dsk-btn dsk-btn--outline" onClick={()=>{++detailSeq.current;setDetail(null);}}>Close</button></div>
 <p>{detail.supplierPhone??""} {detail.supplierEmail??""} {detail.supplierAddress??""}</p>
 <p>Ordered total <strong>{money(detail.totalMinor)}</strong> · Posted receipts <strong>{money(detail.receivedTotalMinor)}</strong> · Price variance <strong>{money(detail.priceVarianceMinor)}</strong></p>
 <p>{detail.canReceive?"Outstanding quantities remain on this issued order. Use the authorized receiving workflow to record delivery.":"No receiving action is available for this order."} Price variance compares actual receiving cost against ordered cost; it is not a payment balance.</p>
 <div className="dsk-table__wrap"><table className="dsk-table"><thead><tr><th>Item / purchase unit</th><th data-num>Ordered</th><th data-num>Received</th><th data-num>Remaining</th><th data-num>Unit cost</th><th data-num>Line total</th><th data-num>Cost variance</th></tr></thead><tbody>{detail.lines.map(x=><tr key={x.id}><td>{x.itemName} · {x.purchaseUnitLabel}</td><td data-num>{x.quantity}</td><td data-num>{x.receivedQuantity}</td><td data-num>{x.remainingQuantity}</td><td data-num>{money(x.unitCostMinor)}</td><td data-num>{money(x.lineTotalMinor)}</td><td data-num>{money(x.priceVarianceMinor)}</td></tr>)}</tbody></table></div>
 <p>Subtotal {money(detail.subtotalMinor)} · Tax {money(detail.taxMinor)}</p>{detail.notes&&<p style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{detail.notes}</p>}
 <h3>Posted delivery history</h3><p>{detail.receipts.length} of {detail.receiptCount} receipts displayed. The posted receipts total covers all deliveries, including those outside the latest 100.</p>
 {detail.receipts.length?<div className="dsk-table__wrap"><table className="dsk-table"><thead><tr><th>Received</th><th>Original reference</th><th>Settlement method</th><th data-num>Total</th></tr></thead><tbody>{detail.receipts.map(x=><tr key={x.id}><td>{new Date(x.receivedAt).toLocaleString("en-GH")}</td><td>{x.supplierReference??x.id}</td><td>{x.settlementMethod.replaceAll("_"," ")}</td><td data-num>{money(x.totalMinor)}</td></tr>)}</tbody></table></div>:<p>No posted deliveries.</p>}
 </section>}
 {loading?<p role="status">Loading purchase orders…</p>:rows&&<><p>{filtered.length} displayed · latest {rows.length} orders in this branch.{rows.length===100?" Older records are not included.":""}</p>{filtered.length===0?<p>No matching orders.</p>:<div className="dsk-table__wrap"><table className="dsk-table"><thead><tr><th>Order</th><th>Supplier</th><th>Status</th><th>Expected delivery</th><th data-num>Ordered total</th><th>Updated</th></tr></thead><tbody>{filtered.map(x=><tr key={x.id}><td><button type="button" className="dsk-btn dsk-btn--ghost" onClick={()=>void open(x.id)}>{x.orderNumber}</button></td><td>{x.supplierName}</td><td>{x.status}</td><td>{x.expectedDeliveryDate??"—"}</td><td data-num>{money(x.totalMinor)}</td><td>{new Date(x.updatedAt).toLocaleDateString("en-GH")}</td></tr>)}</tbody></table></div>}</>}
 </div>;
}
