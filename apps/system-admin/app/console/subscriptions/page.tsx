"use client";
import {DraftPreparation,type DraftContext} from "../../components/billing-draft-preparation";
import { useActionFeedbackMessages } from "../../components/action-feedback";

import { confirmAction } from "../../components/action-dialog";

import { useMemo, useState, type FormEvent } from "react";
import { Badge, Banner, PageHeader, Section } from "../../components/admin-ui";
import { useAdminResource, usePlatformAdminSession } from "../../components/platform-admin-session";

const WRITE_ROLES = new Set(["SUPER_ADMIN", "PLATFORM_ADMIN", "BILLING"]);
type Subscription = { id:string; businessId:string; businessName:string; planId:string; planCode:string; planName:string; status:string; currentPeriodEndsAt:string|null; cancelAtPeriodEnd:boolean; updatedAt:string };
type Plan = { id:string; code:string; name:string; active:boolean };
type Tenant = { id:string; name:string; subscriptionStatus:string|null };
const ACTIONS = ["ACTIVATE","CHANGE_PLAN","PAUSE","REACTIVATE","CANCEL_AT_PERIOD_END","RESUME","CANCEL"] as const;

export default function SubscriptionsPage() {
  const { adminUser, apiFetch } = usePlatformAdminSession();
  const { data, loading, error, reload } = useAdminResource<{ subscriptions: Subscription[] }>("/api/admin/subscriptions");
  const { data: plansData } = useAdminResource<{ plans: Plan[] }>("/api/admin/plans");
  const { data: tenantData } = useAdminResource<{ tenants: Tenant[] }>("/api/admin/tenants");
  const [renewalId,setRenewalId]=useState<string|null>(null);
  const [periodEndId,setPeriodEndId]=useState<string|null>(null);
  const [trialId,setTrialId]=useState<string|null>(null);
  const [previewId,setPreviewId]=useState<string|null>(null);
  const [statusFilter, setStatusFilter] = useState("ALL"); const [query,setQuery]=useState("");
  const [notice,setNotice]=useState<string|null>(null); const [actionError,setActionError]=useState<string|null>(null); const [saving,setSaving]=useState(false);
  useActionFeedbackMessages(notice,actionError);
  const canWrite = Boolean(adminUser && WRITE_ROLES.has(adminUser.role));
  const subscriptions=data?.subscriptions??[]; const plans=plansData?.plans??[];
  const filtered=useMemo(()=>subscriptions.filter((item)=>(statusFilter==="ALL"||item.status===statusFilter)&&`${item.businessName} ${item.planName}`.toLowerCase().includes(query.toLowerCase())),[subscriptions,statusFilter,query]);

  async function assign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form=event.currentTarget; const fd=new FormData(form); const businessId=String(fd.get("businessId")??""); const planId=String(fd.get("planId")??""); const mode=String(fd.get("mode")??"ACTIVE"); const reason=String(fd.get("reason")??"").trim();
    if (!await confirmAction("Confirm subscription assignment? The tenant's available features and billing state can change.")) return;
    setSaving(true); setActionError(null);
    try {
      const response=await apiFetch(`/api/admin/tenants/${encodeURIComponent(businessId)}/subscription`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({planId,mode,reason}),
      });
      const body=await response.json().catch(()=>({})) as {message?:string};
      if(!response.ok) throw new Error(body.message??"Subscription could not be assigned");
      form.reset(); await reload(); setNotice("Subscription assigned.");
    } catch(e) { setActionError(e instanceof Error?e.message:"Subscription could not be assigned"); }
    finally { setSaving(false); }
  }

  async function transition(event: FormEvent<HTMLFormElement>, subscription: Subscription) {
    event.preventDefault();
    const form=event.currentTarget; const fd=new FormData(form); const action=String(fd.get("action")??""); const reason=String(fd.get("reason")??"").trim(); const planId=String(fd.get("planId")??"");
    if (!await confirmAction(`Confirm ${action.toLowerCase().replaceAll("_"," ")} for ${subscription.businessName}?`)) return;
    setSaving(true); setActionError(null);
    try {
      const response=await apiFetch(`/api/admin/subscriptions/${subscription.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({action,reason,expectedUpdatedAt:subscription.updatedAt,...(action==="CHANGE_PLAN"?{planId}:{})}),
      });
      const body=await response.json().catch(()=>({})) as {message?:string};
      if(!response.ok) throw new Error(body.message??"Subscription could not be changed");
      await reload(); setNotice("Subscription updated.");
    } catch(e) { setActionError(e instanceof Error?e.message:"Subscription could not be changed"); }
    finally { setSaving(false); }
  }

  return <div className="admin-page">
    <PageHeader eyebrow="Billing / Subscriptions" title="Tenant subscriptions" subtitle="Assign plans and make audited subscription changes with explicit impact confirmation." />
    {notice?<Banner title="Updated">{notice}</Banner>:null}{error||actionError?<Banner tone="danger" title="Action needed">{error??actionError}</Banner>:null}
    {canWrite&&<BillingAttention key={adminUser?.id+":"+adminUser?.role} onReview={(id,kind)=>{setRenewalId(null);setPeriodEndId(null);setTrialId(null);if(kind==="trial")setTrialId(id);else if(kind==="end")setPeriodEndId(id);else setRenewalId(id);}}/>}
    <div className="admin-billing-toolbar"><input className="admin-field__input" aria-label="Search subscriptions" placeholder="Search tenant or plan" value={query} onChange={e=>setQuery(e.target.value)} /><select className="admin-field__input" value={statusFilter} onChange={e=>setStatusFilter(e.target.value)}><option value="ALL">All statuses</option>{["TRIALING","ACTIVE","PAST_DUE","PAUSED","CANCELED","EXPIRED"].map(s=><option key={s}>{s}</option>)}</select><button className="admin-secondary-button" onClick={()=>void reload()} type="button">Refresh</button></div>
    {loading?<div className="admin-api-state" role="status">Loading subscriptions…</div>:null}
    <div className="admin-billing-grid">{filtered.map(subscription=><article className="admin-billing-card" key={subscription.id}>
      <div className="admin-billing-card__head"><div><strong>{subscription.businessName}</strong><small>{subscription.planName} · {subscription.planCode}</small></div><Badge tone={tone(subscription.status)}>{subscription.status.toLowerCase()}</Badge></div>
      <div className="admin-billing-card__facts"><span>Period ends {formatDate(subscription.currentPeriodEndsAt)}</span><span>{subscription.cancelAtPeriodEnd?"Cancellation scheduled":"Renewal requires review"}</span></div>
      {canWrite?<button className="admin-secondary-button" type="button" onClick={()=>{setTrialId(null);setPeriodEndId(null);setRenewalId(subscription.id);}}>Review renewal</button>:null}
      {canWrite&&(subscription.cancelAtPeriodEnd||subscription.status==="TRIALING")?<button className="admin-secondary-button" type="button" onClick={()=>{setTrialId(null);setRenewalId(null);setPeriodEndId(subscription.id);}}>Review period end</button>:null}
      {canWrite&&subscription.status==="TRIALING"&&!subscription.cancelAtPeriodEnd?<button className="admin-secondary-button" type="button" onClick={()=>{setRenewalId(null);setPeriodEndId(null);setTrialId(subscription.id);}}>Review paid trial conversion</button>:null}
      {canWrite&&subscription.status==="ACTIVE"?<button className="admin-secondary-button" type="button" onClick={()=>setPreviewId(subscription.id)}>Preview plan adjustment</button>:null}
      {canWrite?<form className="admin-billing-inline-form" onSubmit={e=>void transition(e,subscription)}><select className="admin-field__input" name="action" aria-label="Subscription action">{ACTIONS.map(a=><option key={a} value={a}>{a.replaceAll("_"," ")}</option>)}</select><select className="admin-field__input" name="planId" aria-label="Replacement plan"><option value="">Replacement plan (when changing)</option>{plans.filter(p=>p.active).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select><input className="admin-field__input" name="reason" required placeholder="Reason for change" /><button className="admin-primary-button" type="submit" disabled={saving}>Review & confirm</button></form>:null}
    </article>)}</div>
    {canWrite&&renewalId&&<RenewalReview key={adminUser?.id+":"+renewalId} id={renewalId} close={()=>setRenewalId(null)}/>}
    {canWrite&&periodEndId&&<PeriodEndReview key={adminUser?.id+":"+periodEndId} id={periodEndId} close={()=>setPeriodEndId(null)} onFinalized={()=>{setPeriodEndId(null);void reload();setNotice("Period-end decision recorded.");}}/>}
    {canWrite&&trialId&&<TrialConversion key={adminUser?.id+":"+trialId} id={trialId} close={()=>setTrialId(null)} onActivated={()=>{setTrialId(null);void reload();setNotice("Paid trial conversion recorded.");}}/>}
    {canWrite&&previewId&&<PlanChangePreview key={adminUser?.id+":"+previewId} id={previewId} plans={plans.filter(p=>p.active&&p.id!==subscriptions.find(s=>s.id===previewId)?.planId)} close={()=>setPreviewId(null)}/>}
    {!loading&&filtered.length===0?<div className="admin-api-state">No subscriptions match this view.</div>:null}
    {canWrite?<Section title="Assign a subscription" sub="Choose a tenant without a current plan, then confirm the commercial impact." padded><form className="admin-billing-form" onSubmit={assign}><label className="admin-field"><span className="admin-field__label">Tenant</span><select className="admin-field__input" name="businessId" required><option value="">Select tenant</option>{(tenantData?.tenants??[]).map(t=><option key={t.id} value={t.id}>{t.name}{t.subscriptionStatus?` · ${t.subscriptionStatus}`:""}</option>)}</select></label><label className="admin-field"><span className="admin-field__label">Plan</span><select className="admin-field__input" name="planId" required><option value="">Select plan</option>{plans.filter(p=>p.active).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label><label className="admin-field"><span className="admin-field__label">Start mode</span><select className="admin-field__input" name="mode"><option value="ACTIVE">Active now</option><option value="TRIAL">Trial</option></select></label><label className="admin-field"><span className="admin-field__label">Reason</span><input className="admin-field__input" name="reason" required placeholder="Why is this subscription being assigned?" /></label><div className="admin-profile-actions admin-billing-form__wide"><button className="admin-primary-button" disabled={saving} type="submit">Review & confirm assignment</button></div></form></Section>:null}
  </div>;
}
function tone(status:string):"positive"|"warning"|"danger"|"neutral" { if(status==="ACTIVE")return"positive"; if(status==="TRIALING"||status==="PAUSED")return"warning"; if(status==="PAST_DUE")return"danger"; return"neutral"; }
function formatDate(value:string|null){return value?new Date(value).toLocaleDateString():"—";}

type PeriodEvidence={status:string;invoiceId:string|null;invoiceNumber:string|null;total:string|null;netCollected:string|null};
type RenewalEvidence={subscriptionId:string;checkedAt:string;currentPeriodStart:string|null;currentPeriodEnd:string|null;nextPeriodEnd:string|null;decision:string;current:PeriodEvidence;next:PeriodEvidence;draftContext?:DraftContext|null;renewalContext?:RenewalContext|null};
type RenewalContext={subscriptionVersion:string;planVersion:string;currentInvoiceId:string;nextInvoiceId:string;currentInvoiceVersion:string;nextInvoiceVersion:string};
function RenewalReview({id,close}:{id:string;close:()=>void}){
 const {data,loading,error,reload}=useAdminResource<RenewalEvidence>("/api/admin/billing/subscriptions/"+encodeURIComponent(id)+"/renewal-review");
 const review=!loading&&!error&&data?.subscriptionId===id?data:null;
 const [preparing,setPreparing]=useState(false);
 return <Section title="Subscription renewal review" sub="Recorded invoice, payment and refund evidence. No subscription is renewed or charged by this review." padded>
  <button className="admin-secondary-button" type="button" onClick={()=>void reload()}>Refresh evidence</button>
  <button className="admin-secondary-button" type="button" onClick={close}>Close review</button>
  {loading?<p role="status">Reconciling billing periods…</p>:!review?<Banner tone="danger" title="Review unavailable">{error??"No verified renewal evidence."}</Banner>:<>
   <p><Badge tone="neutral">{review.decision.replaceAll("_"," ").toLowerCase()}</Badge></p>
   <div className="admin-billing-grid">{[{label:"Current period",start:review.currentPeriodStart,end:review.currentPeriodEnd,evidence:review.current},{label:"Next period",start:review.currentPeriodEnd,end:review.nextPeriodEnd,evidence:review.next}].map(p=><article className="admin-billing-card" key={p.label}>
    <strong>{p.label}</strong><small>{p.start?.slice(0,10)??"—"} – {p.end?.slice(0,10)??"—"} (UTC)</small>
    <Badge tone={p.evidence.status==="SETTLED"?"positive":"warning"}>{p.evidence.status.replaceAll("_"," ").toLowerCase()}</Badge>
    {p.evidence.invoiceNumber&&<p>Invoice {p.evidence.invoiceNumber}</p>}
    {p.evidence.total&&<p>Invoice total {p.evidence.total}</p>}{p.evidence.netCollected&&<p>Reconciled net collections {p.evidence.netCollected}</p>}
   </article>)}</div>
   {review.decision==="NEXT_INVOICE_REQUIRED"&&review.draftContext&&(preparing?<DraftPreparation key={review.draftContext.subscriptionVersion+review.draftContext.planVersion} row={review.draftContext} periodKind="NEXT" close={()=>setPreparing(false)} onPrepared={()=>{setPreparing(false);void reload();}}/>:<button className="admin-secondary-button" type="button" onClick={()=>setPreparing(true)}>Prepare next-period draft</button>)}
   {review.decision==="SETTLED_RENEWAL_REVIEW"&&review.renewalContext&&<RenewalActivation key={JSON.stringify(review.renewalContext)} id={id} context={review.renewalContext} nextEnd={review.nextPeriodEnd} onRenewed={()=>void reload()}/>}
   <small>Evidence checked {new Date(review.checkedAt).toLocaleString()}. Settlement evidence is not authorization to extend access.</small>
  </>}
 </Section>;
}

function RenewalActivation({id,context,nextEnd,onRenewed}:{id:string;context:RenewalContext;nextEnd:string|null;onRenewed:()=>void}){
 const {apiFetch}=usePlatformAdminSession();
 const [reason,setReason]=useState(""),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 async function renew(){
  if(busy||!confirmed||!reason.trim())return;
  setBusy(true);setError("");
  try{
   const response=await apiFetch("/api/admin/billing/subscriptions/"+encodeURIComponent(id)+"/renew",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...context,confirmed,reason})});
   const result=await response.json().catch(()=>({}));
   if(!response.ok||result.subscriptionId!==id||result.status!=="ACTIVE")throw new Error(result.message??"Renewal could not be confirmed.");
   onRenewed();
  }catch(e){setError(e instanceof Error?e.message:"Renewal could not be confirmed.");}finally{setBusy(false);}
 }
 return <form className="admin-billing-card" onSubmit={e=>{e.preventDefault();void renew();}}>
  <strong>Confirm settled renewal</strong><p>Both periods have reconciled settlement and the next invoice has independent approval. Renew through {nextEnd?.slice(0,10)} (UTC). This changes the subscription period only, not its plan or payments.</p>
  <label>Review reason<input className="admin-field__input" required value={reason} maxLength={500} onChange={e=>setReason(e.target.value)} disabled={busy}/></label>
  <label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} disabled={busy}/> Confirm the reviewed renewal. Later refunds require a separate standing review.</label>
  {error&&<Banner tone="danger" title="Renewal not confirmed">{error}</Banner>}
  <button className="admin-primary-button" type="submit" disabled={busy||!confirmed||!reason.trim()}>{busy?"Renewing…":"Activate settled period"}</button>
 </form>;
}

type PeriodEndEvidence={subscriptionId:string;subscriptionVersion:string;boundary:string|null;action:"CANCEL"|"EXPIRE_TRIAL"|null;status:string;decision:string;futureInvoiceCount:number;openInvoiceCount:number;pendingCheckoutCount:number};
function PeriodEndReview({id,close,onFinalized}:{id:string;close:()=>void;onFinalized:()=>void}){
 const {apiFetch}=usePlatformAdminSession();
 const {data,loading,error,reload}=useAdminResource<PeriodEndEvidence>("/api/admin/billing/subscriptions/"+encodeURIComponent(id)+"/period-end-review");
 const review=!loading&&!error&&data?.subscriptionId===id?data:null;
 const [reason,setReason]=useState(""),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[failure,setFailure]=useState("");
 async function submit(){
  if(!review||review.decision!=="READY_FOR_DECISION"||!confirmed||busy||!reason.trim())return;
  setBusy(true);setFailure("");
  try{
   const response=await apiFetch("/api/admin/billing/subscriptions/"+encodeURIComponent(id)+"/finalize-period-end",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({subscriptionVersion:review.subscriptionVersion,boundary:review.boundary,action:review.action,confirmed,reason})});
   const result=await response.json().catch(()=>({}));
   if(!response.ok||result.subscriptionId!==id||!["CANCELED","EXPIRED"].includes(result.status))throw new Error(result.message??"Decision could not be confirmed.");
   onFinalized();
  }catch(e){setFailure(e instanceof Error?e.message:"Decision could not be confirmed.");}finally{setBusy(false);}
 }
 return <Section title="Review scheduled cancellation or trial expiry" sub="No automatic paid conversion or debt write-off. Review outstanding obligations before confirming." padded>
  <button className="admin-secondary-button" type="button" disabled={busy} onClick={()=>{setConfirmed(false);void reload();}}>Refresh evidence</button>
  <button className="admin-secondary-button" type="button" onClick={close} disabled={busy}>Close</button>
  {loading?<p role="status">Checking period-end evidence…</p>:!review?<Banner tone="danger" title="Review unavailable">{error??"No verified evidence."}</Banner>:<>
   <p>Effective boundary: {review.boundary??"Not available"} · <Badge tone="neutral">{review.decision.replaceAll("_"," ").toLowerCase()}</Badge></p>
   <p>Future or overlapping invoices: {review.futureInvoiceCount} · Open invoices: {review.openInvoiceCount} · Pending checkouts: {review.pendingCheckoutCount}</p>
   {review.decision==="READY_FOR_DECISION"&&<form className="admin-billing-card" onSubmit={e=>{e.preventDefault();void submit();}}>
    <strong>{review.action==="CANCEL"?"Finalize scheduled cancellation":"Expire unpaid trial"}</strong>
    <p>Existing invoices, payments and balances remain recorded. This decision changes subscription status only.</p>
    <label>Reason<input className="admin-field__input" value={reason} onChange={e=>setReason(e.target.value)} maxLength={500} required disabled={busy}/></label>
    <label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} disabled={busy}/> I confirm the reviewed period-end decision.</label>
    {failure&&<Banner tone="danger" title="Decision not confirmed">{failure}</Banner>}
    <button className="admin-primary-button" type="submit" disabled={busy||!confirmed||!reason.trim()}>{busy?"Submitting…":"Confirm period end"}</button>
   </form>}
  </>}
 </Section>;
}

type TrialEvidence={subscriptionId:string;decision:string;periodStart:string|null;periodEnd:string|null;invoice:PeriodEvidence|null;draftContext:DraftContext|null;activationContext:Record<string,unknown>|null};
function TrialConversion({id,close,onActivated}:{id:string;close:()=>void;onActivated:()=>void}){
 const {apiFetch}=usePlatformAdminSession();
 const {data,loading,error,reload}=useAdminResource<TrialEvidence>("/api/admin/billing/subscriptions/"+encodeURIComponent(id)+"/trial-conversion-review");
 const review=!loading&&!error&&data?.subscriptionId===id?data:null;
 const [preparing,setPreparing]=useState(false),[reason,setReason]=useState(""),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[failure,setFailure]=useState("");
 async function activate(){
  if(!review?.activationContext||review.decision!=="READY_FOR_ACTIVATION"||busy||!confirmed||!reason.trim())return;
  setBusy(true);setFailure("");
  try{
   const response=await apiFetch("/api/admin/billing/subscriptions/"+encodeURIComponent(id)+"/activate-paid-trial",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...review.activationContext,reason,confirmed})});
   const result=await response.json().catch(()=>({}));
   if(!response.ok||result.subscriptionId!==id||result.status!=="ACTIVE")throw new Error(result.message??"Conversion could not be confirmed.");
   onActivated();
  }catch(e){setFailure(e instanceof Error?e.message:"Conversion could not be confirmed.");}finally{setBusy(false);}
 }
 return <Section title="Paid trial conversion" sub="The first paid period begins at the trial boundary. No automatic charge or extension." padded>
  <button className="admin-secondary-button" type="button" disabled={busy} onClick={()=>{setConfirmed(false);void reload();}}>Refresh evidence</button>
  <button className="admin-secondary-button" type="button" disabled={busy} onClick={close}>Close</button>
  {loading?<p role="status">Reviewing first paid period…</p>:!review?<Banner tone="danger" title="Review unavailable">{error??"No verified evidence."}</Banner>:<>
   <p>{review.periodStart?.slice(0,10)??"—"} – {review.periodEnd?.slice(0,10)??"—"} (UTC) · <Badge tone="neutral">{review.decision.replaceAll("_"," ").toLowerCase()}</Badge></p>
   {review.invoice&&<p>Invoice {review.invoice.invoiceNumber??"Not issued"} · {review.invoice.status.replaceAll("_"," ").toLowerCase()} · Net collected {review.invoice.netCollected??"Not verified"}</p>}
   {review.decision==="FIRST_INVOICE_REQUIRED"&&review.draftContext&&(preparing?<DraftPreparation key={review.draftContext.subscriptionVersion+review.draftContext.planVersion} row={review.draftContext} periodKind="TRIAL_FIRST" close={()=>setPreparing(false)} onPrepared={()=>{setPreparing(false);void reload();}}/>:<button className="admin-secondary-button" type="button" onClick={()=>setPreparing(true)}>Prepare first paid invoice draft</button>)}
   {review.decision==="READY_FOR_ACTIVATION"&&review.activationContext&&<form className="admin-billing-card" onSubmit={e=>{e.preventDefault();void activate();}}>
    <p>Independently approved invoice and reconciled settlement confirmed. Activate only after trial expiry.</p>
    <label>Reason<input className="admin-field__input" value={reason} onChange={e=>setReason(e.target.value)} maxLength={500} required disabled={busy}/></label>
    <label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} disabled={busy}/> I reviewed the paid agreement and settlement.</label>
    {failure&&<Banner tone="danger" title="Conversion not confirmed">{failure}</Banner>}
    <button className="admin-primary-button" type="submit" disabled={busy||!confirmed||!reason.trim()}>{busy?"Activating…":"Activate paid period"}</button>
   </form>}
  </>}
 </Section>;
}

type AttentionItem={subscriptionId:string;businessName:string;planName:string;status:string;checkedAt:string;trialEnd:string|null;periodEnd:string|null;cancellationDue:boolean;trialReview:boolean;renewalReview:boolean;overdueInvoiceCount:number;refundedCurrentInvoiceCount:number;draftCount:number;pendingCheckoutCount:number};
function BillingAttention({onReview}:{onReview:(id:string,kind:"trial"|"end"|"renewal")=>void}){
 const [cursor,setCursor]=useState<string|null>(null);
 const [history,setHistory]=useState<(string|null)[]>([]);
 const {data,loading,error,reload}=useAdminResource<{items:AttentionItem[];nextCursor:string|null}>("/api/admin/billing/attention"+(cursor?"?after="+encodeURIComponent(cursor):""));
 return <Section title="Billing attention queue" sub="Due in the next seven days, overdue invoices, drafts, pending checkouts and current-period refunds. Review evidence before taking action." padded>
  <button className="admin-secondary-button" type="button" onClick={()=>{if(cursor){setCursor(null);setHistory([]);}else void reload();}}>Refresh from beginning</button>
  {loading?<p role="status">Loading billing attention…</p>:error?<Banner tone="danger" title="Queue unavailable">{error}</Banner>:<>
   {data?.items.length===0&&<p>No matching records on this page.</p>}
   <div className="admin-billing-grid">{data?.items.map(item=><article className="admin-billing-card" key={item.subscriptionId}>
    <strong>{item.businessName}</strong><small>{item.planName} · {item.status}</small>
    {item.cancellationDue&&<p>Scheduled cancellation due</p>}
    {item.trialReview&&<p>Trial review · {item.trialEnd?.slice(0,10)}</p>}
    {item.renewalReview&&<p>Renewal review · {item.periodEnd?.slice(0,10)}</p>}
    {item.overdueInvoiceCount>0&&<p>Overdue invoices: {item.overdueInvoiceCount}</p>}
    {item.refundedCurrentInvoiceCount>0&&<p>Current invoices affected by refunds: {item.refundedCurrentInvoiceCount}</p>}
    {item.draftCount>0&&<p>Draft invoices: {item.draftCount}</p>}
    {item.pendingCheckoutCount>0&&<p>Pending checkouts: {item.pendingCheckoutCount}</p>}
    {item.cancellationDue?<button className="admin-secondary-button" type="button" onClick={()=>onReview(item.subscriptionId,"end")}>Review cancellation</button>:item.trialReview?<><button className="admin-secondary-button" type="button" onClick={()=>onReview(item.subscriptionId,"trial")}>Review paid conversion</button><button className="admin-secondary-button" type="button" onClick={()=>onReview(item.subscriptionId,"end")}>Review trial expiry</button></>:<button className="admin-secondary-button" type="button" onClick={()=>onReview(item.subscriptionId,"renewal")}>Review settlement</button>}
    {(item.draftCount>0||item.overdueInvoiceCount>0||item.pendingCheckoutCount>0)&&<a href="/console/billing/invoices">Open invoice workspace</a>}
   </article>)}</div>
   <div className="admin-billing-toolbar">
    <button className="admin-secondary-button" type="button" disabled={!history.length} onClick={()=>{setCursor(history[history.length-1]??null);setHistory(history.slice(0,-1));}}>Previous</button>
    <span>Page {history.length+1} · {data?.items.length??0} records</span>
    <button className="admin-secondary-button" type="button" disabled={!data?.nextCursor} onClick={()=>{if(data?.nextCursor){setHistory([...history,cursor]);setCursor(data.nextCursor);}}}>Next</button>
   </div>
   <small>Live review queue, not a frozen report. Changes between pages may alter results. No subscription is changed automatically.</small>
  </>}
 </Section>;
}

type ProrationEvidence={subscriptionId:string;targetPlanId:string;currentPlanName:string;targetPlanName:string;decision:string;invoiceNumber:string|null;periodStart:string|null;periodEnd:string|null;checkedAt:string;method:string;estimate:null|{recordedSubtotal:string;catalogSubtotal:string;credit:string;charge:string;delta:string;deltaMinor:number}};
function PlanChangePreview({id,plans,close}:{id:string;plans:Plan[];close:()=>void}){
 const [target,setTarget]=useState("");
 return <Section title="Plan adjustment preview" sub="Indicative remaining-period calculation only. Existing invoices and the plan remain unchanged." padded>
  <label>Replacement plan<select className="admin-field__input" value={target} onChange={e=>setTarget(e.target.value)}><option value="">Choose active plan</option>{plans.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
  <button className="admin-secondary-button" type="button" onClick={close}>Close</button>
  {target&&<ProrationResult key={target} id={id} target={target}/>}
 </Section>;
}
function ProrationResult({id,target}:{id:string;target:string}){
 const {data,loading,error,reload}=useAdminResource<ProrationEvidence>("/api/admin/billing/subscriptions/"+encodeURIComponent(id)+"/plan-change-preview?targetPlanId="+encodeURIComponent(target));
 const review=!loading&&!error&&data?.subscriptionId===id&&data.targetPlanId===target?data:null;
 return <div className="admin-billing-card">
  <button className="admin-secondary-button" type="button" onClick={()=>void reload()}>Refresh preview</button>
  {loading?<p role="status">Checking historical billing and remaining period…</p>:!review?<Banner tone="danger" title="Preview unavailable">{error??"No verified preview."}</Banner>:<>
   <strong>{review.currentPlanName} → {review.targetPlanName}</strong>
   <p><Badge tone="neutral">{review.decision.replaceAll("_"," ").toLowerCase()}</Badge></p>
   {review.invoiceNumber&&<p>Current invoice: {review.invoiceNumber}</p>}
   {review.estimate&&<div className="admin-billing-detail">
    <div><span>Recorded period subtotal</span><strong>{review.estimate.recordedSubtotal}</strong></div>
    <div><span>Replacement catalog subtotal</span><strong>{review.estimate.catalogSubtotal}</strong></div>
    <div><span>Illustrative unused subtotal credit</span><strong>{review.estimate.credit}</strong></div>
    <div><span>Illustrative remaining-period charge</span><strong>{review.estimate.charge}</strong></div>
    <div><span>Indicative difference</span><strong>{review.estimate.delta}</strong></div>
   </div>}
   <p>{review.method}</p><small>Checked {new Date(review.checkedAt).toLocaleString()}. Do not collect or refund based on this preview.</small>
  </>}
 </div>;
}
