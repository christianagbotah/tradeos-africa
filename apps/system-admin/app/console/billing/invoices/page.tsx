"use client";

import { useMemo, useState } from "react";
import { Badge, Banner, PageHeader, Section } from "../../../components/admin-ui";
import { useAdminResource, usePlatformAdminSession } from "../../../components/platform-admin-session";

type Invoice={id:string;businessId:string;businessName:string;subscriptionId:string;invoiceNumber:string;currencyCode:string;subtotalMinor:number;taxMinor:number;totalMinor:number;amountPaidMinor:number;status:string;periodStart:string;periodEnd:string;issuedAt:string;dueAt:string;paidAt:string|null;provider:string|null;providerInvoiceReference:string|null;createdAt:string;updatedAt:string};

export default function InvoicesPage(){
  const {apiFetch,adminUser}=usePlatformAdminSession(); const {data,loading,error,reload}=useAdminResource<{invoices:Invoice[]}>("/api/admin/billing/invoices");
  const [statusFilter,setStatusFilter]=useState("ALL"); const [query,setQuery]=useState(""); const [selectedInvoiceId,setSelectedInvoiceId]=useState<string|null>(null); const [detail,setDetail]=useState<Invoice|null>(null); const [detailError,setDetailError]=useState<string|null>(null);
  const invoices=data?.invoices??[]; const filtered=useMemo(()=>invoices.filter(i=>(statusFilter==="ALL"||i.status===statusFilter)&&`${i.invoiceNumber} ${i.businessName}`.toLowerCase().includes(query.toLowerCase())),[invoices,statusFilter,query]);
  async function openInvoice(id:string){setSelectedInvoiceId(id);setDetailError(null);try{const r=await apiFetch(`/api/admin/billing/invoices/${encodeURIComponent(id)}`);const b=await r.json().catch(()=>({})) as {invoice?:Invoice;message?:string};if(!r.ok||!b.invoice)throw new Error(b.message??"Invoice could not be loaded");setDetail(b.invoice);}catch(e){setDetailError(e instanceof Error?e.message:"Invoice could not be loaded");}}
  return <div className="admin-page"><PageHeader eyebrow="Billing / Invoices" title="Subscription invoices" subtitle="Authoritative TradeOS SaaS invoices, kept separate from tenant sales and cashbook payments." />
    {adminUser&&["SUPER_ADMIN","PLATFORM_ADMIN","BILLING"].includes(adminUser.role)?<BillingReadiness key={adminUser.id+":"+adminUser.role}/>:null}
    {error||detailError?<Banner tone="danger" title="Could not load billing data">{error??detailError}</Banner>:null}
    <div className="admin-billing-toolbar"><input className="admin-field__input" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search invoice or tenant" aria-label="Search invoices"/><select className="admin-field__input" value={statusFilter} onChange={e=>setStatusFilter(e.target.value)}>{["ALL","DRAFT","OPEN","PARTIALLY_PAID","PAID","VOID","UNCOLLECTIBLE","REFUNDED"].map(s=><option key={s} value={s}>{s.replaceAll("_"," ")}</option>)}</select><button className="admin-secondary-button" type="button" onClick={()=>void reload()}>Refresh</button></div>
    {loading?<div className="admin-api-state" role="status">Loading invoices…</div>:null}
    <div className="admin-billing-grid">{filtered.map(invoice=><article className="admin-billing-card" key={invoice.id}><div className="admin-billing-card__head"><div><strong>{invoice.invoiceNumber}</strong><small>{invoice.businessName}</small></div><Badge tone={tone(invoice.status)}>{invoice.status.toLowerCase().replaceAll("_"," ")}</Badge></div><div className="admin-billing-card__amount">{formatMinor(invoice.totalMinor,invoice.currencyCode)}</div><div className="admin-billing-card__facts"><span>Paid {formatMinor(invoice.amountPaidMinor,invoice.currencyCode)}</span><span>Due {new Date(invoice.dueAt).toLocaleDateString()}</span></div><button className="admin-secondary-button" type="button" onClick={()=>void openInvoice(invoice.id)}>{selectedInvoiceId===invoice.id?"Refresh details":"View invoice"}</button></article>)}</div>
    {!loading&&filtered.length===0?<div className="admin-api-state">No invoices match this view.</div>:null}
    {detail?<Section title={`Invoice ${detail.invoiceNumber}`} sub="Commercial and provider details are shown only when you drill in." padded><div className="admin-billing-detail"><div><span>Tenant</span><strong>{detail.businessName}</strong></div><div><span>Subtotal</span><strong>{formatMinor(detail.subtotalMinor,detail.currencyCode)}</strong></div><div><span>Tax</span><strong>{formatMinor(detail.taxMinor,detail.currencyCode)}</strong></div><div><span>Paid</span><strong>{formatMinor(detail.amountPaidMinor,detail.currencyCode)}</strong></div><div><span>Period</span><strong>{new Date(detail.periodStart).toLocaleDateString()} – {new Date(detail.periodEnd).toLocaleDateString()}</strong></div><div><span>Provider</span><strong>{detail.provider??"Not assigned"}</strong></div></div><details className="admin-billing-details"><summary>Provider reference & identifiers</summary><code>{detail.providerInvoiceReference??"No provider invoice reference"}</code><code>{detail.id}</code></details>{detail.status==="DRAFT"&&adminUser&&["SUPER_ADMIN","PLATFORM_ADMIN","BILLING"].includes(adminUser.role)?<DraftReview key={adminUser.id+":"+detail.id+":"+detail.updatedAt} invoiceId={detail.id} onDecided={()=>{void openInvoice(detail.id);void reload();}}/>:null}</Section>:null}
  </div>;
}
function formatMinor(amountMinor:number,currencyCode:string){try{return new Intl.NumberFormat("en-GH",{style:"currency",currency:currencyCode}).format(amountMinor/100);}catch{return `${currencyCode} ${(amountMinor/100).toFixed(2)}`;}}
function tone(status:string):"positive"|"warning"|"danger"|"neutral"{if(status==="PAID")return"positive";if(status==="OPEN"||status==="PARTIALLY_PAID")return"warning";if(status==="UNCOLLECTIBLE")return"danger";return"neutral";}

type ReadinessRow={subscriptionId:string;businessName:string;planName:string;status:string;periodStart:string|null;periodEnd:string|null;currentPlanPrice:{currencyCode:string;minorUnits:string};reviewStatus:string;subscriptionVersion:string;planVersion:string;currencySymbol:string};
function BillingReadiness(){
  const {data,loading,error,reload}=useAdminResource<{subscriptions:ReadinessRow[];truncated:boolean}>("/api/admin/billing/readiness");
  const [selected,setSelected]=useState<ReadinessRow|null>(null);
  return <Section title="Billing readiness review" sub="Review current periods and prepare internal, non-collectible drafts. No charges or renewals are created." padded>
    <button className="admin-secondary-button" type="button" onClick={()=>void reload()}>Refresh billing review</button>
    {loading?<p role="status">Checking subscription periods…</p>:error?<Banner tone="danger" title="Review unavailable">{error}</Banner>:<>
      {data?.truncated?<p>Showing the first 200 subscriptions. This is not a complete review.</p>:null}
      {data?.subscriptions.length===0?<p>No subscriptions to review.</p>:null}
      <div className="admin-billing-grid">{data?.subscriptions.map(row=><article className="admin-billing-card" key={row.subscriptionId}>
        <strong>{row.businessName}</strong><small>{row.planName} · {row.status}</small>
        <p>{row.periodStart?.slice(0,10)??"No start"} – {row.periodEnd?.slice(0,10)??"No end"}</p>
        <Badge tone="warning">{row.reviewStatus.replaceAll("_"," ").toLowerCase()}</Badge>
        <small>Current catalog price is not a historical price or invoice authorization.</small>
        {["HISTORY_REVIEW","PRICE_AND_TAX_REVIEW"].includes(row.reviewStatus)&&<button className="admin-secondary-button" type="button" onClick={()=>setSelected(row)}>Prepare draft</button>}
      </article>)}</div>
    </>}
    {selected&&<DraftPreparation key={selected.subscriptionId+selected.subscriptionVersion+selected.planVersion} row={selected} close={()=>setSelected(null)} onPrepared={()=>{setSelected(null);void reload();}}/>}
  </Section>;
}

function DraftPreparation({row,close,onPrepared}:{row:ReadinessRow;close:()=>void;onPrepared:()=>void}){
 const {apiFetch}=usePlatformAdminSession();
 const [requestId]=useState(()=>crypto.randomUUID());
 const [subtotal,setSubtotal]=useState(""),[tax,setTax]=useState(""),[dueDate,setDueDate]=useState(""),[reference,setReference]=useState(""),[reason,setReason]=useState("");
 const [busy,setBusy]=useState(false),[error,setError]=useState("");
 async function prepare(){
  if(busy)return;setBusy(true);setError("");
  try{
   const res=await apiFetch("/api/admin/billing/subscriptions/"+encodeURIComponent(row.subscriptionId)+"/draft",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({requestId,subscriptionVersion:row.subscriptionVersion,planVersion:row.planVersion,currencyCode:row.currentPlanPrice.currencyCode,subtotal,tax,dueDate,reviewReference:reference,reason})});
   const result=await res.json().catch(()=>({}));
   if(!res.ok||result.status!=="DRAFT")throw new Error(result.message??"Draft could not be prepared.");
   onPrepared();
  }catch(e){setError(e instanceof Error?e.message:"Draft could not be prepared.");}finally{setBusy(false);}
 }
 return <form className="admin-billing-card" onSubmit={e=>{e.preventDefault();void prepare();}}>
  <strong>Prepare draft — {row.businessName}</strong>
  <p>{row.planName} · {row.periodStart?.slice(0,10)} – {row.periodEnd?.slice(0,10)} (UTC)</p>
  <p>Enter amounts from an approved commercial record. Tax must be explicitly reviewed; no amount is inferred. This draft cannot be collected or seen by merchants.</p>
  <label>Reviewed subtotal ({row.currencySymbol})<input className="admin-field__input" required inputMode="decimal" value={subtotal} onChange={e=>setSubtotal(e.target.value)} disabled={busy}/></label>
  <label>Reviewed tax ({row.currencySymbol})<input className="admin-field__input" required inputMode="decimal" value={tax} onChange={e=>setTax(e.target.value)} disabled={busy}/></label>
  <label>Due date (UTC)<input className="admin-field__input" required type="date" value={dueDate} onChange={e=>setDueDate(e.target.value)} disabled={busy}/></label>
  <label>Approved pricing and tax reference<input className="admin-field__input" required maxLength={500} value={reference} onChange={e=>setReference(e.target.value)} disabled={busy}/></label>
  <label>Preparation reason<input className="admin-field__input" required maxLength={500} value={reason} onChange={e=>setReason(e.target.value)} disabled={busy}/></label>
  {error&&<Banner tone="danger" title="Draft not confirmed">{error}</Banner>}
  <button className="admin-secondary-button" type="submit" disabled={busy}>{busy?"Preparing…":"Save internal draft"}</button>
  <button className="admin-secondary-button" type="button" onClick={close} disabled={busy}>Cancel</button>
 </form>;
}

type DraftEvidence={invoiceId:string;expectedUpdatedAt:string;preparedByCurrentUser:boolean;pricingReference:string;preparationReason:string;periodStart:string;periodEnd:string;dueAt:string;subtotal:string;tax:string;total:string};
function DraftReview({invoiceId,onDecided}:{invoiceId:string;onDecided:()=>void}){
 const {apiFetch}=usePlatformAdminSession();
 const {data,loading,error}=useAdminResource<DraftEvidence>("/api/admin/billing/invoices/"+encodeURIComponent(invoiceId)+"/draft-review");
 const [decision,setDecision]=useState("ISSUE"),[reason,setReason]=useState(""),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[failure,setFailure]=useState("");
 const review=!loading&&!error&&data?.invoiceId===invoiceId?data:null;
 async function submit(){
  if(!review||!confirmed||busy||(decision==="ISSUE"&&review.preparedByCurrentUser))return;
  setBusy(true);setFailure("");
  try{
   const response=await apiFetch("/api/admin/billing/invoices/"+encodeURIComponent(invoiceId)+"/draft-decision",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({decision,reason,confirmed,expectedUpdatedAt:review.expectedUpdatedAt})});
   const result=await response.json().catch(()=>({}));
   if(!response.ok||result.invoiceId!==invoiceId)throw new Error(result.message??"Decision could not be confirmed.");
   onDecided();
  }catch(e){setFailure(e instanceof Error?e.message:"Decision could not be confirmed.");}finally{setBusy(false);}
 }
 return <section className="admin-billing-card" aria-label="Draft approval">
  <strong>Review and decide</strong>
  {loading?<p role="status">Checking recorded preparation…</p>:!review?<Banner tone="danger" title="Draft evidence unavailable">{error??"Refresh and try again."}</Banner>:<form onSubmit={e=>{e.preventDefault();void submit();}}>
    <p>Subtotal {review.subtotal} · Tax {review.tax} · Total <strong>{review.total}</strong></p>
    <p>Period {review.periodStart.slice(0,10)} – {review.periodEnd.slice(0,10)} · Due {review.dueAt.slice(0,10)} (UTC)</p>
    <p>Pricing and tax reference: {review.pricingReference}</p><p>Preparation reason: {review.preparationReason}</p>
    {review.preparedByCurrentUser&&<p>Another authorized reviewer must approve issuance. You may void this draft instead.</p>}
    <label>Decision<select className="admin-field__input" value={decision} onChange={e=>{setDecision(e.target.value);setConfirmed(false);}} disabled={busy}><option value="ISSUE" disabled={review.preparedByCurrentUser}>Approve and issue</option><option value="VOID">Void draft</option></select></label>
    <label>Review reason<input className="admin-field__input" required maxLength={500} value={reason} onChange={e=>setReason(e.target.value)} disabled={busy}/></label>
    <label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} disabled={busy}/> {decision==="ISSUE"?"I reviewed the agreed price, tax, period and due date. Issuance makes the invoice visible and collectible; it does not charge the merchant.":"I confirm this draft should be voided without issuing it."}</label>
    {failure&&<Banner tone="danger" title="Decision not confirmed">{failure}</Banner>}
    <button className="admin-secondary-button" type="submit" disabled={busy||!confirmed||!reason.trim()||(decision==="ISSUE"&&review.preparedByCurrentUser)}>{busy?"Submitting…":decision==="ISSUE"?"Issue invoice":"Void draft"}</button>
  </form>}
 </section>;
}
