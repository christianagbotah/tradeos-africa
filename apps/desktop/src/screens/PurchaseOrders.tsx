import {useEffect,useRef,useState} from "react";
import type {DesktopRuntime,DesktopReadyState} from "../lib/desktop-runtime.js";
import {canReadPurchaseOrders,type OrderSummary,type PurchaseOrder} from "../lib/purchase-order-directory.js";
import {newPurchaseDraft,buildPurchaseDraft,canDraftPurchaseOrders,canControlPurchaseOrders,type PurchaseDraft,type PurchaseDraftInput,type PurchaseCatalogItem} from "../lib/purchase-order-drafts.js";
import type {SupplierContact} from "../lib/supplier-directory.js";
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
 const [draft,setDraft]=useState<PurchaseDraft|null>(null),[supplierRows,setSupplierRows]=useState<SupplierContact[]>([]),[catalog,setCatalog]=useState<PurchaseCatalogItem[]>([]),[itemSearch,setItemSearch]=useState(""),[saving,setSaving]=useState(false),[preparing,setPreparing]=useState(false),[frozen,setFrozen]=useState<PurchaseDraftInput|null>(null),[notice,setNotice]=useState("");
 const listSeq=useRef(0),detailSeq=useRef(0),saveLock=useRef(false),live=useRef(true);
 useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
 const canDraft=canDraftPurchaseOrders(actor.role),canControl=canControlPurchaseOrders(actor.role);
 const [action,setAction]=useState<"issue"|"cancel"|null>(null),[statusUncertain,setStatusUncertain]=useState(false);
 async function changeStatus(){
  if(!detail||!action||!canControl||!current()||saveLock.current||statusUncertain)return;
  saveLock.current=true;setSaving(true);setError("");setNotice("");
  try{
   const next=await runtime.api.changeReviewedPurchaseStatus(actor,scope,detail,action);
   if(!live.current||!current())return;
   ++listSeq.current;++detailSeq.current;setDetail(next);setRows(old=>[next,...(old??[]).filter(x=>x.id!==next.id)].slice(0,100));setAction(null);setStatusUncertain(false);setNotice("Order status confirmed: "+next.status);setRevision(n=>n+1);
  }catch{if(live.current){setStatusUncertain(true);setError("Status change not confirmed. Reload the order and review current delivery evidence.");}}
  finally{saveLock.current=false;if(live.current)setSaving(false);}
 }
 async function startDraft(order?:PurchaseOrder){
  if(!canDraft||saveLock.current||!current())return;
  saveLock.current=true;setPreparing(true);setError("");setNotice("");
  try{
   const [s,c]=await Promise.all([runtime.api.getSupplierDirectory(actor),runtime.api.getPurchaseCatalog(actor)]);
   if(!live.current||!current())return;
   setSupplierRows(s);setCatalog(c);setDraft(newPurchaseDraft(crypto.randomUUID(),order));setFrozen(null);setItemSearch("");
  }catch{if(live.current)setError("Supplier and catalog reference data could not be verified.");}
  finally{saveLock.current=false;if(live.current)setPreparing(false);}
 }
 function change(patch:Partial<PurchaseDraft>){if(!frozen&&!saveLock.current)setDraft(old=>old?{...old,...patch}:old);}
 async function saveDraft(){
  if(!draft||!canDraft||!current()||saveLock.current||(frozen&&draft.revision))return;
  let input:PurchaseDraftInput;
  try{input=frozen??buildPurchaseDraft(draft,scope,supplierRows,catalog);}catch(e){setError(e instanceof Error?e.message:"Check order details.");return;}
  saveLock.current=true;setSaving(true);setError("");setFrozen(input);
  try{
   const order=await runtime.api.savePurchaseDraft(actor,scope,input,draft.revision);
   if(!live.current||!current())return;
   ++detailSeq.current;++listSeq.current;setRows(old=>[order,...(old??[]).filter(o=>o.id!==order.id)].slice(0,100));setDetail(order);setDraft(null);setFrozen(null);setStatus("ALL");setQuery("");setNotice("Draft confirmed: "+order.orderNumber);setRevision(n=>n+1);
   window.requestAnimationFrame(()=>document.getElementById("desktop-po-detail")?.scrollIntoView({block:"start"}));
  }catch{if(live.current&&current())setError(draft.revision?"Revision not confirmed. Close and reload the original order.":"Save not confirmed. Retry only this unchanged request, or close and check the directory for the original order before creating another.");}
  finally{saveLock.current=false;if(live.current)setSaving(false);}
 }
 useEffect(()=>{
  const n=++listSeq.current;setRows(null);setLoading(true);setError("");
  void runtime.api.getPurchaseOrders(actor,scope).then(r=>{if(n===listSeq.current&&current())setRows(r);}).catch(()=>{if(n===listSeq.current)setError("Purchase orders could not be verified. Refresh to try again.");}).finally(()=>{if(n===listSeq.current)setLoading(false);});
  return()=>{++listSeq.current;};
 },[runtime,key,revision]);
 useEffect(()=>()=>{++detailSeq.current;},[]);
 async function open(id:string){
  const n=++detailSeq.current;setDetail(null);setAction(null);setStatusUncertain(false);setDetailLoading(true);setError("");
  try{const result=await runtime.api.getPurchaseOrder(actor,scope,id);if(n===detailSeq.current&&current())setDetail(result);}
  catch{if(n===detailSeq.current)setError("Delivery evidence could not be reconciled. Refresh the order.");}
  finally{if(n===detailSeq.current)setDetailLoading(false);}
 }
 function refresh(){++detailSeq.current;setAction(null);setStatusUncertain(false);setDetail(null);setDetailLoading(false);setRevision(n=>n+1);}
 const filtered=(rows??[]).filter(r=>(status==="ALL"||r.status===status)&&(r.orderNumber+" "+r.supplierName).toLowerCase().includes(query.trim().toLowerCase()));
 const money=(n:number)=>fmtMoneyMinor(n,scope.currencyCode);
 return <div className="dsk-screen">
 <div className="dsk-screen__head"><div><div className="dsk-screen__eyebrow">{ready.branch.name} · Procurement</div><h1 className="dsk-screen__title">Purchase orders</h1><p className="dsk-screen__subtitle">Review supplier orders and posted delivery evidence. This view does not receive stock or create liabilities.</p></div><div className="dsk-cmdbar">{canDraft&&<button type="button" className="dsk-btn dsk-btn--gold" disabled={!!draft||!!action||preparing||saving} onClick={()=>void startDraft()}>New order</button>}<button type="button" className="dsk-btn dsk-btn--outline" disabled={loading||!!draft||preparing||saving} onClick={refresh}><IconRefresh width={16} height={16}/>Refresh</button></div></div>
 <div className="dsk-cmdbar"><div className="dsk-cmdbar__search"><IconSearch className="dsk-cmdbar__search-icon"/><input type="search" className="dsk-cmdbar__search-input" aria-label="Search purchase orders" placeholder="Order number or supplier" value={query} onChange={e=>setQuery(e.target.value)} maxLength={160}/></div><label>Status <select value={status} onChange={e=>setStatus(e.target.value)}><option value="ALL">All</option><option value="DRAFT">Draft</option><option value="ISSUED">Issued</option><option value="CANCELLED">Cancelled</option></select></label></div>
 {notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}{preparing&&<p role="status">Verifying supplier and purchase catalog…</p>}
 {draft&&<section className="dsk-card"><h3>{draft.revision?"Revise draft order":"New purchase order"}</h3><p>Draft only. No inventory, payable or payment is posted until the separate receiving process.</p><form onSubmit={e=>{e.preventDefault();void saveDraft();}}>
 <fieldset disabled={saving||!!frozen} style={{border:0,margin:0,padding:0,minWidth:0}}><div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(180px,1fr))",gap:12}}>
 <label>Supplier<select required className="dsk-input" value={draft.supplierId} onChange={e=>change({supplierId:e.target.value})}><option value="">Select supplier</option>{supplierRows.filter(s=>s.active).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label>Expected delivery<input type="date" className="dsk-input" value={draft.delivery} onChange={e=>change({delivery:e.target.value})}/></label></div>
 <label>Notes<textarea className="dsk-input" maxLength={2000} value={draft.notes} onChange={e=>change({notes:e.target.value})}/></label>
 <div className="dsk-table__wrap"><table className="dsk-table"><thead><tr><th>Purchase item / unit</th><th>Quantity</th><th>Unit cost ({scope.currencyCode==="GHS"?"₵":scope.currencyCode})</th><th>Action</th></tr></thead><tbody>{draft.lines.map((l,i)=><tr key={l.itemId}><td>{catalog.find(x=>x.id===l.itemId)?.name??"Unavailable product"} · {l.purchaseUnitCode}</td><td><input aria-label={"Quantity line "+(i+1)} className="dsk-input" inputMode="decimal" required value={l.quantity} onChange={e=>change({lines:draft.lines.map((x,j)=>j===i?{...x,quantity:e.target.value}:x)})}/></td><td><input aria-label={"Cost line "+(i+1)} className="dsk-input" inputMode="decimal" required value={l.cost} onChange={e=>change({lines:draft.lines.map((x,j)=>j===i?{...x,cost:e.target.value}:x)})}/></td><td><button type="button" className="dsk-btn dsk-btn--ghost" onClick={()=>change({lines:draft.lines.filter((_,j)=>j!==i)})}>Remove</button></td></tr>)}</tbody></table></div>
 <label>Find purchase product<input className="dsk-input" type="search" value={itemSearch} onChange={e=>setItemSearch(e.target.value)} placeholder="Name or SKU"/></label>
 <div style={{maxHeight:220,overflowY:"auto"}}>{catalog.filter(i=>!draft.lines.some(l=>l.itemId===i.id)&&(i.name+" "+(i.sku??"")).toLowerCase().includes(itemSearch.trim().toLowerCase())).slice(0,30).map(i=><div className="dsk-cmdbar" key={i.id}><strong>{i.name}</strong>{i.units.map(u=><button key={u.code} type="button" className="dsk-btn dsk-btn--outline" disabled={draft.lines.length>=50} onClick={()=>change({lines:[...draft.lines,{itemId:i.id,purchaseUnitCode:u.code,quantity:"1",cost:""}]})}>{u.label}</button>)}</div>)}</div>
 </fieldset><p>Server calculates the final order total. {draft.lines.length}/50 items.</p><div className="dsk-cmdbar"><button type="submit" className="dsk-btn dsk-btn--gold" disabled={saving||!!(frozen&&draft.revision)}>{saving?"Saving…":frozen?"Retry identical request":"Save draft"}</button><button type="button" className="dsk-btn dsk-btn--outline" disabled={saving} onClick={()=>{setDraft(null);setFrozen(null);refresh();}}>{frozen?"Close and refresh":"Cancel"}</button></div></form></section>}
 {detailLoading&&<p role="status">Verifying order and posted deliveries…</p>}
 {detail&&!draft&&<section className="dsk-card" id="desktop-po-detail"><div className="dsk-card__head"><div><h3>{detail.orderNumber} · {detail.supplierName}</h3><p>{detail.status} · {detail.fulfillmentStatus.replaceAll("_"," ")} · Expected: {detail.expectedDeliveryDate??"Not specified"}</p></div><div className="dsk-cmdbar">{canDraft&&!action&&!statusUncertain&&detail.status==="DRAFT"&&<button type="button" className="dsk-btn dsk-btn--gold" disabled={preparing||saving} onClick={()=>void startDraft(detail)}>Edit draft</button>}<button type="button" className="dsk-btn dsk-btn--outline" disabled={preparing||saving} onClick={()=>{++detailSeq.current;setDetail(null);setAction(null);setStatusUncertain(false);}}>Close</button></div></div>
 {canControl&&<div className="dsk-cmdbar">{statusUncertain?<button type="button" className="dsk-btn dsk-btn--outline" onClick={()=>void open(detail.id)}>Reload order</button>:action?<><p role="alert">{action==="issue"?"Issue this reviewed order? Issued lines cannot be edited.":"Cancel outstanding fulfillment? Existing posted receipts and financial history remain."} {detail.orderNumber} · {money(detail.totalMinor)} · {detail.receiptCount} posted deliveries</p><button type="button" className="dsk-btn dsk-btn--gold" disabled={saving} onClick={()=>void changeStatus()}>{saving?"Submitting…":"Confirm "+action}</button><button type="button" className="dsk-btn dsk-btn--outline" disabled={saving} onClick={()=>setAction(null)}>Keep unchanged</button></>:<>{detail.status==="DRAFT"&&<button type="button" className="dsk-btn dsk-btn--gold" disabled={saving||preparing} onClick={()=>setAction("issue")}>Issue order</button>}{detail.status!=="CANCELLED"&&<button type="button" className="dsk-btn dsk-btn--outline" disabled={saving||preparing} onClick={()=>setAction("cancel")}>Cancel order</button>}</>}</div>}
 <p>{detail.supplierPhone??""} {detail.supplierEmail??""} {detail.supplierAddress??""}</p>
 <p>Ordered total <strong>{money(detail.totalMinor)}</strong> · Posted receipts <strong>{money(detail.receivedTotalMinor)}</strong> · Price variance <strong>{money(detail.priceVarianceMinor)}</strong></p>
 <p>{detail.canReceive?"Outstanding quantities remain on this issued order. Use the authorized receiving workflow to record delivery.":"No receiving action is available for this order."} Price variance compares actual receiving cost against ordered cost; it is not a payment balance.</p>
 <div className="dsk-table__wrap"><table className="dsk-table"><thead><tr><th>Item / purchase unit</th><th data-num>Ordered</th><th data-num>Received</th><th data-num>Remaining</th><th data-num>Unit cost</th><th data-num>Line total</th><th data-num>Cost variance</th></tr></thead><tbody>{detail.lines.map(x=><tr key={x.id}><td>{x.itemName} · {x.purchaseUnitLabel}</td><td data-num>{x.quantity}</td><td data-num>{x.receivedQuantity}</td><td data-num>{x.remainingQuantity}</td><td data-num>{money(x.unitCostMinor)}</td><td data-num>{money(x.lineTotalMinor)}</td><td data-num>{money(x.priceVarianceMinor)}</td></tr>)}</tbody></table></div>
 <p>Subtotal {money(detail.subtotalMinor)} · Tax {money(detail.taxMinor)}</p>{detail.notes&&<p style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{detail.notes}</p>}
 <h3>Posted delivery history</h3><p>{detail.receipts.length} of {detail.receiptCount} receipts displayed. The posted receipts total covers all deliveries, including those outside the latest 100.</p>
 {detail.receipts.length?<div className="dsk-table__wrap"><table className="dsk-table"><thead><tr><th>Received</th><th>Original reference</th><th>Settlement method</th><th data-num>Total</th></tr></thead><tbody>{detail.receipts.map(x=><tr key={x.id}><td>{new Date(x.receivedAt).toLocaleString("en-GH")}</td><td>{x.supplierReference??x.id}</td><td>{x.settlementMethod.replaceAll("_"," ")}</td><td data-num>{money(x.totalMinor)}</td></tr>)}</tbody></table></div>:<p>No posted deliveries.</p>}
 </section>}
 {loading?<p role="status">Loading purchase orders…</p>:rows&&<><p>{filtered.length} displayed · latest {rows.length} orders in this branch.{rows.length===100?" Older records are not included.":""}</p>{filtered.length===0?<p>No matching orders.</p>:<div className="dsk-table__wrap"><table className="dsk-table"><thead><tr><th>Order</th><th>Supplier</th><th>Status</th><th>Expected delivery</th><th data-num>Ordered total</th><th>Updated</th></tr></thead><tbody>{filtered.map(x=><tr key={x.id}><td><button type="button" className="dsk-btn dsk-btn--ghost" disabled={!!draft||preparing||saving} onClick={()=>void open(x.id)}>{x.orderNumber}</button></td><td>{x.supplierName}</td><td>{x.status}</td><td>{x.expectedDeliveryDate??"—"}</td><td data-num>{money(x.totalMinor)}</td><td>{new Date(x.updatedAt).toLocaleDateString("en-GH")}</td></tr>)}</tbody></table></div>}</>}
 </div>;
}
