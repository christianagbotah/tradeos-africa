import {useEffect,useRef,useState} from "react";
import type {DesktopRuntime,DesktopReadyState} from "../lib/desktop-runtime.js";
import type {PurchaseReceiptRow,PurchaseReceiptDetail} from "../lib/purchase-receipts.js";
import {canReadPurchaseOrders} from "../lib/purchase-order-directory.js";
import {fmtMoneyMinor} from "../lib/format.js";
import {AccessState} from "../components/AccessState.js";
type Props={runtime:DesktopRuntime|null;ready:DesktopReadyState|null;online:boolean;demoMode:boolean;onSignIn:()=>void};
export function PurchaseReceipts({runtime,ready,online,demoMode,onSignIn}:Props){
 if(demoMode)return <div className="dsk-screen"><h1>Purchase receipts</h1><p>Sign in to review actual receiving history.</p></div>;
 if(!runtime||!ready)return <AccessState kind="sign-in-required" onSignIn={onSignIn}/>;
 if(!online||!canReadPurchaseOrders(ready.membership.role))return <div className="dsk-screen"><h1>Purchase receipts</h1><p>Online access and an authorized business role are required.</p></div>;
 return <Directory runtime={runtime} ready={ready}/>;
}
function Directory({runtime,ready}:{runtime:DesktopRuntime;ready:DesktopReadyState}){
 const scope={businessId:ready.business.id,branchId:ready.branch.id};
 const actor={userId:ready.user.id,businessId:scope.businessId,role:ready.membership.role,staffId:ready.membership.staffId};
 const key=JSON.stringify([actor.userId,actor.businessId,scope.branchId,actor.role,actor.staffId]);
 const current=()=>{const r=runtime.getCurrentReadyState();return !!r&&JSON.stringify([r.user.id,r.business.id,r.branch.id,r.membership.role,r.membership.staffId])===key;};
 const [rows,setRows]=useState<PurchaseReceiptRow[]|null>(null),[detail,setDetail]=useState<PurchaseReceiptDetail|null>(null),[query,setQuery]=useState(""),[method,setMethod]=useState("ALL"),[revision,setRevision]=useState(0),[loading,setLoading]=useState(false),[detailBusy,setDetailBusy]=useState(false),[error,setError]=useState("");
 const list=useRef(0),selected=useRef(0);
 useEffect(()=>{const n=++list.current;setRows(null);setLoading(true);setError("");void runtime.api.getPurchaseReceipts(actor,scope).then(v=>{if(n===list.current&&current())setRows(v);}).catch(()=>{if(n===list.current)setError("Purchase receipt directory could not be verified.");}).finally(()=>{if(n===list.current)setLoading(false);});return()=>{++list.current;};},[runtime,key,revision]);
 useEffect(()=>()=>{++selected.current;},[]);
 async function open(id:string){
  const n=++selected.current;setDetail(null);setDetailBusy(true);setError("");
  try{const v=await runtime.api.getPurchaseReceipt(actor,scope,id);if(n===selected.current&&current())setDetail(v);}catch{if(n===selected.current)setError("Receipt evidence could not be reconciled. Refresh the original receipt.");}finally{if(n===selected.current)setDetailBusy(false);}
 }
 function refresh(){++selected.current;setDetail(null);setDetailBusy(false);setRevision(n=>n+1);}
 const filtered=(rows??[]).filter(x=>(method==="ALL"||x.settlementMethod===method)&&[x.supplierName,x.supplierReference??"",x.purchaseOrderNumber??"",x.id].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
 const money=(n:number,code:string)=>fmtMoneyMinor(n,code)+(code==="GHS"?"":" "+code);
 const p=detail?.purchase,t=detail?.returnTotals;
 return <div className="dsk-screen"><div className="dsk-screen__head"><div><div className="dsk-screen__eyebrow">{ready.branch.name} · Procurement</div><h1 className="dsk-screen__title">Purchase receipts</h1><p className="dsk-screen__subtitle">Posted goods received, stock conversions and supplier return evidence. This is historical evidence, not a payment or stock-entry form.</p></div><button type="button" className="dsk-btn dsk-btn--outline" disabled={loading} onClick={refresh}>Refresh</button></div>
 <div className="dsk-cmdbar"><input type="search" aria-label="Search purchase receipts" placeholder="Supplier, reference or order" value={query} maxLength={160} onChange={e=>setQuery(e.target.value)}/><label>Settlement <select value={method} onChange={e=>setMethod(e.target.value)}><option value="ALL">All</option>{["SUPPLIER_CREDIT","CASH","MOMO","BANK","CARD","OTHER"].map(m=><option key={m} value={m}>{m.replaceAll("_"," ")}</option>)}</select></label></div>
 {error&&<p role="alert">{error}</p>}{detailBusy&&<p role="status">Verifying receiving and return evidence…</p>}
 {detail&&p&&<section className="dsk-card"><div className="dsk-card__head"><div><h3>{p.supplierName} · {money(p.totalMinor,p.currencyCode)}</h3><p>{p.status} · {p.settlementMethod.replaceAll("_"," ")} · {new Date(p.receivedAt).toLocaleString("en-GH")}</p></div><button type="button" className="dsk-btn dsk-btn--outline" onClick={()=>{++selected.current;setDetail(null);}}>Close</button></div>
 <p>Supplier reference: {p.supplierReference??"Not recorded"} · Purchase order: {p.purchaseOrderNumber??"Not recorded"} · Receiver: {p.receiverName??"Not available"}</p>
 <div className="dsk-table__wrap"><table className="dsk-table"><thead><tr><th>Item</th><th>Purchase quantity</th><th>Stock quantity</th><th data-num>Unit cost</th><th data-num>Received value</th><th>Returned quantity</th><th>Remaining quantity</th></tr></thead><tbody>{detail.lines.map(l=><tr key={l.id}><td>{l.itemName}</td><td>{l.purchaseQuantity} {l.purchaseUnitCode}</td><td>{l.stockQuantity} {l.stockUnitCode}</td><td data-num>{money(l.unitCostMinor,p.currencyCode)}</td><td data-num>{money(l.lineCostMinor,p.currencyCode)}</td><td>{t?l.returnedQuantity+" "+l.purchaseUnitCode:"Not verified"}</td><td>{t?l.remainingQuantity+" "+l.purchaseUnitCode:"Not verified"}</td></tr>)}</tbody></table></div>
 <h3>Return reconciliation</h3>{t?<><p>Original receipt <strong>{money(t.receiptMinor,p.currencyCode)}</strong> · Supplier recovery <strong>{money(t.recoveryMinor,p.currencyCode)}</strong> · Receipt less recovery <strong>{money(t.receiptLessRecoveryMinor,p.currencyCode)}</strong></p><p>Inventory value removed {money(t.inventoryRemovedMinor,p.currencyCode)} · Price variance {money(t.varianceMinor,p.currencyCode)}</p><p>{detail.returns.length} of {t.count} return cases shown. Totals cover all posted returns. Receipt less recovery is not the current payable balance.</p></>:<p role="alert">Complete return evidence is not verified. Do not infer remaining stock or supplier credit from this list.</p>}
 {t&&detail.returns.length>0&&<div className="dsk-table__wrap"><table className="dsk-table"><thead><tr><th>Date</th><th>Recovery method</th><th data-num>Supplier recovery</th><th data-num>Inventory removed</th><th data-num>Variance</th></tr></thead><tbody>{detail.returns.map(v=><tr key={v.id}><td>{new Date(v.occurredAt).toLocaleString("en-GH")}</td><td>{v.recoveryMethod.replaceAll("_"," ")}</td><td data-num>{money(v.supplierRecoveryMinor,p.currencyCode)}</td><td data-num>{money(v.inventoryValueRemovedMinor,p.currencyCode)}</td><td data-num>{money(v.purchasePriceVarianceMinor,p.currencyCode)}</td></tr>)}</tbody></table></div>}</section>}
 {loading?<p role="status">Loading purchase receipts…</p>:rows&&<><p>{filtered.length} of {rows.length} loaded receipts. {rows.length===100?"Only the latest 100 are included.":""}</p>{filtered.length===0?<p>No matching receipts.</p>:<div className="dsk-table__wrap"><table className="dsk-table"><thead><tr><th>Supplier</th><th>Reference</th><th>Received</th><th>Settlement</th><th data-num>Total</th></tr></thead><tbody>{filtered.map(x=><tr key={x.id}><td><button type="button" className="dsk-btn dsk-btn--ghost" onClick={()=>void open(x.id)}>{x.supplierName}</button></td><td>{x.supplierReference??x.purchaseOrderNumber??"—"}</td><td>{new Date(x.receivedAt).toLocaleDateString("en-GH")}</td><td>{x.settlementMethod.replaceAll("_"," ")}</td><td data-num>{money(x.totalMinor,x.currencyCode)}</td></tr>)}</tbody></table></div>}</>}
 </div>;
}
