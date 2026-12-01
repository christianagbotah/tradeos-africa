import {useEffect,useRef,useState} from "react";
import type {DesktopRuntime,DesktopReadyState} from "../lib/desktop-runtime.js";
import {supplierForm,normalizeSupplierForm,canManageSupplierContact,canManageSupplierTerms,type SupplierForm,type SupplierContact,type SupplierDetail} from "../lib/supplier-directory.js";
import {canReadPurchaseOrders} from "../lib/purchase-order-directory.js";
import {fmtMoneyMinor} from "../lib/format.js";
import {AccessState} from "../components/AccessState.js";
type Props={runtime:DesktopRuntime|null;ready:DesktopReadyState|null;online:boolean;demoMode:boolean;onSignIn:()=>void};
export function Suppliers({runtime,ready,online,demoMode,onSignIn}:Props){
 if(demoMode)return <div className="dsk-screen"><h1>Suppliers</h1><p>Sign in to view actual supplier records.</p></div>;
 if(!runtime||!ready)return <AccessState kind="sign-in-required" onSignIn={onSignIn}/>;
 if(!online||!canReadPurchaseOrders(ready.membership.role))return <div className="dsk-screen"><h1>Suppliers</h1><p>Online access and an authorized business role are required.</p></div>;
 return <Directory runtime={runtime} ready={ready}/>;
}
function Directory({runtime,ready}:{runtime:DesktopRuntime;ready:DesktopReadyState}){
 const actor={userId:ready.user.id,businessId:ready.business.id,role:ready.membership.role,staffId:ready.membership.staffId};
 const scope=JSON.stringify([actor,ready.branch.id]);
 const current=()=>{const r=runtime.getCurrentReadyState();return !!r&&JSON.stringify([{userId:r.user.id,businessId:r.business.id,role:r.membership.role,staffId:r.membership.staffId},r.branch.id])===scope;};
 const [rows,setRows]=useState<SupplierContact[]|null>(null),[detail,setDetail]=useState<SupplierDetail|null>(null),[query,setQuery]=useState(""),[active,setActive]=useState("ALL"),[revision,setRevision]=useState(0),[loading,setLoading]=useState(false),[detailBusy,setDetailBusy]=useState(false),[error,setError]=useState("");
 const [form,setForm]=useState<SupplierForm|null>(null),[saving,setSaving]=useState(false),[uncertain,setUncertain]=useState(false),[notice,setNotice]=useState("");
 const list=useRef(0),selected=useRef(0),saveLock=useRef(false),live=useRef(true);
 useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
 const canEdit=canManageSupplierContact(actor.role),canTerms=canManageSupplierTerms(actor.role);
 function startForm(row?:SupplierContact){if(saveLock.current||!canEdit)return;setForm(supplierForm(row));setUncertain(false);setNotice("");setError("");}
 function change(patch:Partial<SupplierForm>){if(!saveLock.current&&!uncertain)setForm(old=>old?{...old,...patch}:old);}
 async function save(){
  if(!form||!canEdit||!current()||saveLock.current||uncertain)return;
  let input:ReturnType<typeof normalizeSupplierForm>;
  try{input=normalizeSupplierForm(form,actor.role);}catch(e){setError(e instanceof Error?e.message:"Check supplier details.");return;}
  saveLock.current=true;setSaving(true);setError("");setNotice("");
  try{
   const row=await runtime.api.saveSupplierContact(actor,input,form.revision);
   if(!live.current||!current())return;
   ++list.current;setRows(old=>[row,...(old??[]).filter(x=>x.id!==row.id)].slice(0,200));
   setForm(null);setUncertain(false);setQuery("");setActive("ALL");setNotice("Supplier profile confirmed by the server.");
   await open(row.id);setRevision(n=>n+1);
  }catch{if(live.current&&current()){setUncertain(true);setError("Save not confirmed. Do not create a duplicate. Close this form and refresh the directory before making another change.");}}
  finally{saveLock.current=false;if(live.current)setSaving(false);}
 }
 useEffect(()=>{const n=++list.current;setRows(null);setLoading(true);setError("");void runtime.api.getSupplierDirectory(actor).then(v=>{if(n===list.current&&current())setRows(v);}).catch(()=>{if(n===list.current)setError("Supplier directory could not be verified.");}).finally(()=>{if(n===list.current)setLoading(false);});return()=>{++list.current;};},[runtime,scope,revision]);
 useEffect(()=>()=>{++selected.current;},[]);
 async function open(id:string){
  const n=++selected.current;setDetail(null);setDetailBusy(true);setError("");
  try{const v=await runtime.api.getSupplierDetail(actor,id);if(n===selected.current&&current())setDetail(v);}catch{if(n===selected.current)setError("Supplier evidence could not be reconciled. Refresh before continuing.");}finally{if(n===selected.current)setDetailBusy(false);}
 }
 function refresh(){if(saving)return;++selected.current;setDetail(null);setDetailBusy(false);setRevision(n=>n+1);}
 const filtered=(rows??[]).filter(x=>(active==="ALL"||(active==="ACTIVE")===x.active)&&[x.name,x.phone??"",x.email??""].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
 const money=(n:number,code:string)=>fmtMoneyMinor(n,code)+" "+(code==="GHS"?"":code);
 return <div className="dsk-screen"><div className="dsk-screen__head"><div><div className="dsk-screen__eyebrow">{ready.business.name} · Procurement</div><h1 className="dsk-screen__title">Suppliers</h1><p className="dsk-screen__subtitle">Business-wide supplier accounts and posted payable evidence across all branches. No payment or receipt is posted here.</p></div><div className="dsk-cmdbar">{canEdit&&<button type="button" className="dsk-btn dsk-btn--gold" disabled={!!form||saving||loading} onClick={()=>startForm()}>New supplier</button>}<button type="button" className="dsk-btn dsk-btn--outline" disabled={loading||!!form||saving} onClick={refresh}>Refresh</button></div></div>
 <div className="dsk-cmdbar"><input type="search" aria-label="Search suppliers" placeholder="Name, phone or email" value={query} maxLength={160} onChange={e=>setQuery(e.target.value)}/><label>Status <select value={active} onChange={e=>setActive(e.target.value)}><option value="ALL">All</option><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option></select></label></div>
 {notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}
 {form&&<section className="dsk-card"><h3>{form.revision?"Edit supplier profile":"New supplier"}</h3><p>Only contact details and permitted payment terms are changed. Existing financial history is retained.</p>
 <form onSubmit={e=>{e.preventDefault();void save();}}><fieldset disabled={saving||uncertain} style={{border:0,padding:0,margin:0,minWidth:0}}>
 <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(180px,1fr))",gap:12}}>
 <label>Supplier name<input className="dsk-input" required maxLength={180} value={form.name} onChange={e=>change({name:e.target.value})}/></label>
 <label>Phone<input className="dsk-input" type="tel" maxLength={40} value={form.phone} onChange={e=>change({phone:e.target.value})}/></label>
 <label>Email<input className="dsk-input" type="email" maxLength={254} value={form.email} onChange={e=>change({email:e.target.value})}/></label>
 {canTerms&&<label>Payment terms (days)<input className="dsk-input" type="number" min={0} max={3650} step={1} value={form.terms} onChange={e=>change({terms:e.target.value})}/></label>}
 </div><label>Address<textarea className="dsk-input" maxLength={500} value={form.address} onChange={e=>change({address:e.target.value})}/></label>
 {form.revision&&<label><input type="checkbox" checked={form.active} onChange={e=>change({active:e.target.checked})}/> Active supplier (inactive records retain their ledger)</label>}
 </fieldset><div className="dsk-cmdbar"><button type="submit" className="dsk-btn dsk-btn--gold" disabled={saving||uncertain}>{saving?"Saving…":"Save supplier"}</button><button type="button" className="dsk-btn dsk-btn--outline" disabled={saving} onClick={()=>{setForm(null);setUncertain(false);refresh();}}>{uncertain?"Close and refresh":"Cancel"}</button></div></form></section>}
 {detailBusy&&<p role="status">Verifying account evidence…</p>}
 {detail&&<section className="dsk-card"><div className="dsk-card__head"><div><h3>{detail.supplier.name}</h3><p>{detail.supplier.active?"Active":"Inactive"} · {detail.supplier.paymentTermsDays} day payment terms</p></div><div className="dsk-cmdbar">{canEdit&&<button type="button" className="dsk-btn dsk-btn--gold" disabled={!!form||saving} onClick={()=>startForm(detail.supplier)}>Edit supplier</button>}<button type="button" className="dsk-btn dsk-btn--outline" disabled={!!form||saving} onClick={()=>{++selected.current;setDetail(null);}}>Close</button></div></div><p>{detail.supplier.phone??""} {detail.supplier.email??""} {detail.supplier.address??""}</p>
 <h3>Recorded accounts by currency</h3>{detail.currencyTotals.length===0?<p>No posted ledger or credit obligations.</p>:<div className="dsk-table__wrap"><table className="dsk-table"><thead><tr><th>Currency</th><th data-num>Net payable ledger</th><th data-num>Open obligations</th><th data-num>Ledger entries</th></tr></thead><tbody>{detail.currencyTotals.map(t=><tr key={t.currencyCode}><td>{t.currencyCode==="GHS"?"₵":t.currencyCode}</td><td data-num>{money(t.balanceMinor,t.currencyCode)}</td><td data-num>{money(t.openMinor,t.currencyCode)}</td><td data-num>{t.ledgerCount}</td></tr>)}</tbody></table></div>}<p>Net ledger balance and open credit obligations are separate evidence. Negative balances are retained, not converted to positive amounts due. Currencies are never added together.</p>
 <h3>Credit obligations</h3><p>Showing {Math.min(100,detail.obligations.length)} of {detail.obligations.length} obligations, open first.</p>{detail.obligations.length>0&&<div className="dsk-table__wrap"><table className="dsk-table"><thead><tr><th>Purchase reference</th><th>Due</th><th data-num>Original</th><th data-num>Outstanding</th></tr></thead><tbody>{detail.obligations.slice(0,100).map(o=><tr key={o.id}><td>{o.purchaseId}</td><td>{new Date(o.dueAt).toLocaleDateString("en-GH")}</td><td data-num>{money(o.originalMinor,o.currencyCode)}</td><td data-num>{money(o.openMinor,o.currencyCode)}</td></tr>)}</tbody></table></div>}
 <h3>Recent posted ledger</h3><p>{detail.ledger.length} latest entries displayed; per-currency totals cover the full history.</p>{detail.ledger.length>0&&<div className="dsk-table__wrap"><table className="dsk-table"><thead><tr><th>Date</th><th>Source</th><th>Method</th><th data-num>Balance change</th></tr></thead><tbody>{detail.ledger.map(l=><tr key={l.id}><td>{new Date(l.occurredAt).toLocaleString("en-GH")}</td><td>{l.sourceType.replaceAll("_"," ")}</td><td>{l.method.replaceAll("_"," ")}</td><td data-num>{money(l.balanceDeltaMinor,l.currencyCode)}</td></tr>)}</tbody></table></div>}</section>}
 {loading?<p role="status">Loading suppliers…</p>:rows&&<><p>{filtered.length} of {rows.length} loaded suppliers. {rows.length===200?"The directory is limited to 200 records.":""}</p>{filtered.length===0?<p>No matching suppliers.</p>:<div className="dsk-table__wrap"><table className="dsk-table"><thead><tr><th>Supplier</th><th>Phone</th><th>Email</th><th>Status</th><th>Payment terms</th></tr></thead><tbody>{filtered.map(x=><tr key={x.id}><td><button type="button" className="dsk-btn dsk-btn--ghost" disabled={!!form||saving} onClick={()=>void open(x.id)}>{x.name}</button></td><td>{x.phone??"—"}</td><td>{x.email??"—"}</td><td>{x.active?"Active":"Inactive"}</td><td>{x.paymentTermsDays} days</td></tr>)}</tbody></table></div>}</>}
 </div>;
}
