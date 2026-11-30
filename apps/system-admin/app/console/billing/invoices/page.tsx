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
    {detail?<Section title={`Invoice ${detail.invoiceNumber}`} sub="Commercial and provider details are shown only when you drill in." padded><div className="admin-billing-detail"><div><span>Tenant</span><strong>{detail.businessName}</strong></div><div><span>Subtotal</span><strong>{formatMinor(detail.subtotalMinor,detail.currencyCode)}</strong></div><div><span>Tax</span><strong>{formatMinor(detail.taxMinor,detail.currencyCode)}</strong></div><div><span>Paid</span><strong>{formatMinor(detail.amountPaidMinor,detail.currencyCode)}</strong></div><div><span>Period</span><strong>{new Date(detail.periodStart).toLocaleDateString()} – {new Date(detail.periodEnd).toLocaleDateString()}</strong></div><div><span>Provider</span><strong>{detail.provider??"Not assigned"}</strong></div></div><details className="admin-billing-details"><summary>Provider reference & identifiers</summary><code>{detail.providerInvoiceReference??"No provider invoice reference"}</code><code>{detail.id}</code></details></Section>:null}
  </div>;
}
function formatMinor(amountMinor:number,currencyCode:string){try{return new Intl.NumberFormat("en-GH",{style:"currency",currency:currencyCode}).format(amountMinor/100);}catch{return `${currencyCode} ${(amountMinor/100).toFixed(2)}`;}}
function tone(status:string):"positive"|"warning"|"danger"|"neutral"{if(status==="PAID")return"positive";if(status==="OPEN"||status==="PARTIALLY_PAID")return"warning";if(status==="UNCOLLECTIBLE")return"danger";return"neutral";}

type ReadinessRow={subscriptionId:string;businessName:string;planName:string;status:string;periodStart:string|null;periodEnd:string|null;currentPlanPrice:{currencyCode:string;minorUnits:string};reviewStatus:string};
function BillingReadiness(){
  const {data,loading,error,reload}=useAdminResource<{subscriptions:ReadinessRow[];truncated:boolean}>("/api/admin/billing/readiness");
  return <Section title="Billing readiness review" sub="Read-only review of current subscription periods. No invoices or charges are created." padded>
    <button className="admin-secondary-button" type="button" onClick={()=>void reload()}>Refresh billing review</button>
    {loading?<p role="status">Checking subscription periods…</p>:error?<Banner tone="danger" title="Review unavailable">{error}</Banner>:<>
      {data?.truncated?<p>Showing the first 200 subscriptions. This is not a complete review.</p>:null}
      {data?.subscriptions.length===0?<p>No subscriptions to review.</p>:null}
      <div className="admin-billing-grid">{data?.subscriptions.map(row=><article className="admin-billing-card" key={row.subscriptionId}>
        <strong>{row.businessName}</strong><small>{row.planName} · {row.status}</small>
        <p>{row.periodStart?.slice(0,10)??"No start"} – {row.periodEnd?.slice(0,10)??"No end"}</p>
        <Badge tone="warning">{row.reviewStatus.replaceAll("_"," ").toLowerCase()}</Badge>
        <small>Current catalog price is not a historical price or invoice authorization.</small>
      </article>)}</div>
    </>}
  </Section>;
}
