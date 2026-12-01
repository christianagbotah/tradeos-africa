import {useEffect,useRef,useState} from "react";
import type {DesktopRuntime,DesktopReadyState} from "../lib/desktop-runtime.js";
import type {PostedSaleSummary,PostedSaleDetail} from "../lib/desktop-api-client.js";
import {validPostedSales,validPostedSale,postedReceiptAvailable,postedSaleDate} from "../lib/posted-sales.js";
import {fmtMoneyMinor} from "../lib/format.js";
import {ReceiptDownload} from "../components/CheckoutDialog.js";
import {IconSearch,IconRefresh,IconClose,IconReceipt} from "../components/icons.js";

export function PostedSales({runtime,ready}:{runtime:DesktopRuntime;ready:DesktopReadyState}){
 const {businessId}=ready.membership,branchId=ready.branch.id,timezone=ready.branch.timezone;
 const [query,setQuery]=useState(""),[revision,setRevision]=useState(0),[status,setStatus]=useState("all");
 const [result,setResult]=useState<{key:string;rows:PostedSaleSummary[]}|null>(null);
 const [failure,setFailure]=useState<{key:string;message:string}|null>(null);
 const [selected,setSelected]=useState<string|null>(null),[detail,setDetail]=useState<PostedSaleDetail|null>(null),[detailError,setDetailError]=useState("");
 const seq=useRef(0),detailSeq=useRef(0);
 const key=JSON.stringify([query,revision]);
 useEffect(()=>{
  const token=++seq.current;
  const timer=window.setTimeout(()=>{void(async()=>{
   try{const response=await runtime.api.getPostedSales(businessId,branchId,query);
    if(!validPostedSales(response))throw Error("Invalid sales response.");
    if(seq.current===token)setResult({key,rows:response.sales});
   }catch{if(seq.current===token)setFailure({key,message:"Sales history is unavailable. Refresh to try again."});}
  })();},250);
  return()=>{window.clearTimeout(timer);++seq.current;};
 },[runtime,businessId,branchId,key,query]);
 useEffect(()=>()=>{++detailSeq.current;},[]);
 async function open(id:string){
  const token=++detailSeq.current;setSelected(id);setDetail(null);setDetailError("");
  try{
   const response=await runtime.api.getPostedSale(businessId,id);
   if(!validPostedSale(response,businessId,branchId,id))throw Error("Invalid sale scope or amount.");
   if(detailSeq.current===token)setDetail(response.sale);
  }catch{if(detailSeq.current===token)setDetailError("Sale detail could not be verified for this branch.");}
 }
 function close(){++detailSeq.current;setSelected(null);setDetail(null);setDetailError("");}
 function refresh(){close();setRevision(n=>n+1);}
 const rows=result?.key===key?result.rows:null,error=failure?.key===key?failure.message:null;
 const filtered=(rows??[]).filter(r=>status==="all"||r.status===status);
 const scope=JSON.stringify([ready.user.id,businessId,branchId,ready.membership.role]);
 return <div className="dsk-screen">
  <div className="dsk-screen__head"><div><div className="dsk-screen__eyebrow">Money &amp; records</div><h1 className="dsk-screen__title">Posted sales</h1><p className="dsk-screen__subtitle">Server-recorded sales and payment status for {ready.branch.name}. Search receipt ID, customer or phone.</p></div><button type="button" className="dsk-btn dsk-btn--outline" onClick={refresh}><IconRefresh width={16} height={16}/>Refresh</button></div>
  <div className="dsk-cmdbar"><div className="dsk-cmdbar__search"><IconSearch className="dsk-cmdbar__search-icon"/><input type="search" className="dsk-cmdbar__search-input" aria-label="Search posted sales" placeholder="Receipt ID, customer or phone" maxLength={100} value={query} onChange={e=>{close();setQuery(e.target.value);}}/></div>
  <label>Status <select value={status} onChange={e=>setStatus(e.target.value)}><option value="all">All statuses</option>{Array.from(new Set((rows??[]).map(r=>r.status))).map(s=><option key={s} value={s}>{s.replaceAll("_"," ")}</option>)}</select></label></div>
  {error?<p role="alert">{error}</p>:rows===null?<p role="status">Loading sales…</p>:<>
   <p className="dsk-text-muted">{filtered.length} displayed · latest {rows.length} matching records. Status filter applies to this list.{rows.length===100?" Search for older records.":""}</p>
   {filtered.length===0?<div className="dsk-empty"><IconReceipt width={32} height={32}/><p>No matching posted sales.</p></div>:<div className="dsk-table__wrap"><table className="dsk-table"><thead><tr><th>Sale</th><th>Customer / cashier</th><th>Date</th><th>Payment status</th><th data-num>Total</th><th>Status</th></tr></thead><tbody>
    {filtered.map(s=><tr key={s.id}><td><button type="button" className="dsk-btn dsk-btn--ghost" onClick={()=>void open(s.id)}>{s.id.slice(0,8).toUpperCase()} · View</button></td><td>{s.customer?.name??"Walk-in customer"}<div className="dsk-text-muted">{s.cashierName??"Cashier unavailable"}</div></td><td>{postedSaleDate(s.completedAt??s.createdAt,timezone)}</td><td>{s.payments.map((p,i)=><div key={i}>{p.method} · {p.status}</div>)}{s.payments.length===0&&"No payment recorded"}</td><td data-num>{fmtMoneyMinor(s.totalMinor,s.currencyCode)}{s.refundTotalMinor>0&&<div className="dsk-text-muted">Refund {fmtMoneyMinor(s.refundTotalMinor,s.currencyCode)}</div>}{s.refundPendingMinor>0&&<div className="dsk-text-muted">Pending {fmtMoneyMinor(s.refundPendingMinor,s.currencyCode)}</div>}{s.refundSettledMinor>0&&<div className="dsk-text-muted">Settled {fmtMoneyMinor(s.refundSettledMinor,s.currencyCode)}</div>}{s.refundFailedMinor>0&&<div className="dsk-text-muted">Failed {fmtMoneyMinor(s.refundFailedMinor,s.currencyCode)}</div>}</td><td>{s.status.replaceAll("_"," ")}</td></tr>)}
   </tbody></table></div>}
  </>}
  {selected&&<div className="dsk-dialog-overlay" role="presentation"><div className="dsk-dialog dsk-dialog--lg" role="dialog" aria-modal="true" aria-labelledby="posted-sale-title">
   <div className="dsk-dialog__head"><div><h2 className="dsk-dialog__title" id="posted-sale-title">Sale details</h2><div className="dsk-dialog__sub">{selected}</div></div><button type="button" className="dsk-dialog__close" aria-label="Close sale details" onClick={close}><IconClose width={16} height={16}/></button></div>
   <div className="dsk-dialog__body">{detailError?<p role="alert">{detailError}</p>:!detail?<p role="status">Loading verified details…</p>:<>
    <h3>{detail.status.replaceAll("_"," ")} · {fmtMoneyMinor(detail.totalMinor,detail.currencyCode)}</h3>
    <p>{detail.customer?.name??"Walk-in customer"} · {postedSaleDate(detail.completedAt??detail.createdAt,timezone)}</p>
    <div className="dsk-table__wrap"><table className="dsk-table"><thead><tr><th>Item</th><th>Quantity</th><th>Net unit price</th><th>Line total</th></tr></thead><tbody>{detail.lines.map(l=><tr key={l.id}><td>{l.itemName}{l.quantityReturned>0&&<small> · Returned {l.quantityReturned}</small>}</td><td>{l.quantity} {l.saleUnitCode}</td><td>{fmtMoneyMinor(l.unitNetMinor,detail.currencyCode)}</td><td>{fmtMoneyMinor(l.lineTotalMinor,detail.currencyCode)}</td></tr>)}</tbody></table></div>
    <h3>Recorded payments</h3>{detail.payments.map(p=><p key={p.id}>{p.method} · {p.status} · {fmtMoneyMinor(p.amountMinor,detail.currencyCode)}{p.refundedMinor>0?" · Refund recorded "+fmtMoneyMinor(p.refundedMinor,detail.currencyCode):""}</p>)}
    {detail.payments.length===0&&<p>No payment recorded.</p>}
    {postedReceiptAvailable(detail)?<ReceiptDownload key={scope+":"+detail.id} saleId={detail.id} downloadReceipt={async(id,paper)=>{
      const bytes=await runtime.api.downloadReceiptPdf(businessId,branchId,id,paper);
      const current=runtime.getCurrentReadyState();
      if(!current||JSON.stringify([current.user.id,current.membership.businessId,current.branch.id,current.membership.role])!==scope)throw Error("Business session changed during download.");
      return bytes;
    }}/>:<p>Official receipt unavailable for this sale status.</p>}
   </>}</div>
   <div className="dsk-dialog__foot"><button type="button" className="dsk-btn dsk-btn--primary" onClick={close}>Close</button></div>
  </div></div>}
 </div>;
}
