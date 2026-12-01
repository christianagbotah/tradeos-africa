import {useEffect,useRef,useState} from "react";
import type {DesktopRuntime,DesktopReadyState} from "../lib/desktop-runtime.js";
import type {PostedSaleSummary,PostedSaleDetail} from "../lib/desktop-api-client.js";
import {validPostedSales,validPostedSale,postedReceiptAvailable,postedSaleDate} from "../lib/posted-sales.js";
import {fmtMoneyMinor} from "../lib/format.js";
import {collectiblePosSale} from "../lib/desktop-electronic-payment.js";
import {HostedCheckoutLink,ReceiptDownload} from "../components/CheckoutDialog.js";
import {IconSearch,IconRefresh,IconClose,IconReceipt} from "../components/icons.js";

export function PostedSales({runtime,ready}:{runtime:DesktopRuntime;ready:DesktopReadyState}){
 const {businessId}=ready.membership,branchId=ready.branch.id,timezone=ready.branch.timezone;
 const [query,setQuery]=useState(""),[revision,setRevision]=useState(0),[status,setStatus]=useState("all");
 const [result,setResult]=useState<{key:string;rows:PostedSaleSummary[]}|null>(null);
 const [failure,setFailure]=useState<{key:string;message:string}|null>(null);
 const [selected,setSelected]=useState<string|null>(null),[detail,setDetail]=useState<PostedSaleDetail|null>(null),[detailError,setDetailError]=useState("");
 const seq=useRef(0),detailSeq=useRef(0),paymentLock=useRef(false);
 const [paymentBusy,setPaymentBusy]=useState(false),[paymentLink,setPaymentLink]=useState<string|null>(null),[paymentNotice,setPaymentNotice]=useState("");
 const paymentAllowed=!!detail&&["OWNER","ADMIN","MANAGER","CASHIER","SALES","STAFF"].includes(ready.membership.role)&&collectiblePosSale(detail,businessId,branchId,detail.id,detail.totalMinor);
 async function reviewPayment(verify:boolean){
  if(!detail||!paymentAllowed||paymentLock.current)return;
  const original=detail,token=detailSeq.current,actor={businessId,userId:ready.user.id,role:ready.membership.role,staffId:ready.membership.staffId};
  const current=()=>{const now=runtime.getCurrentReadyState();return token===detailSeq.current&&!!now&&now.user.id===actor.userId&&now.business.id===businessId&&now.branch.id===branchId&&now.membership.role===actor.role&&now.membership.staffId===actor.staffId;};
  paymentLock.current=true;setPaymentBusy(true);setPaymentNotice("");setPaymentLink(null);
  try{
   if(!current())throw Error("Workspace changed.");
   if(verify){
    if(!runtime.api.verifyPosElectronicPayment)throw Error("Verification unavailable.");
    const state=await runtime.api.verifyPosElectronicPayment(actor,branchId,original.id,original.totalMinor);
    if(current()){
      const refreshToken=detailSeq.current+1;
      await open(original.id);
      const now=runtime.getCurrentReadyState();
      if(detailSeq.current===refreshToken&&now?.user.id===actor.userId&&now.business.id===businessId&&now.branch.id===branchId&&now.membership.role===actor.role&&now.membership.staffId===actor.staffId){
        setRevision(n=>n+1);setPaymentNotice(state==="PAID"?"Server verified payment. Review the refreshed original sale.":"Payment not confirmed. Do not create a replacement sale.");
      }
    }
   }else{
    if(!runtime.api.preparePosElectronicCheckout)throw Error("Payment recovery unavailable.");
    const url=await runtime.api.preparePosElectronicCheckout(actor,branchId,original.id,original.totalMinor,crypto.randomUUID());
    if(current())setPaymentLink(url);
   }
  }catch{if(current())setPaymentNotice("Original payment could not be opened or verified. Refresh and review before proceeding.");}
  finally{paymentLock.current=false;setPaymentBusy(false);}
 }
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
  const token=++detailSeq.current;setSelected(id);setDetail(null);setDetailError("");setPaymentLink(null);setPaymentNotice("");
  try{
   const response=await runtime.api.getPostedSale(businessId,id);
   if(!validPostedSale(response,businessId,branchId,id))throw Error("Invalid sale scope or amount.");
   if(detailSeq.current===token)setDetail(response.sale);
  }catch{if(detailSeq.current===token)setDetailError("Sale detail could not be verified for this branch.");}
 }
 function close(){++detailSeq.current;setSelected(null);setDetail(null);setDetailError("");setPaymentLink(null);setPaymentNotice("");}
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
    {paymentAllowed&&<div><p>Original payment awaits independent verification.</p><button type="button" className="dsk-btn dsk-btn--outline" disabled={paymentBusy} onClick={()=>void reviewPayment(false)}>Prepare original payment page</button><button type="button" className="dsk-btn dsk-btn--outline" disabled={paymentBusy} onClick={()=>void reviewPayment(true)}>Check payment status</button>{paymentLink&&<HostedCheckoutLink url={paymentLink}/>}</div>}
    {paymentNotice&&<p role="status">{paymentNotice}</p>}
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
