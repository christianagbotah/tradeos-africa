import {useEffect,useRef,useState} from "react";
import type {DesktopReadyState,DesktopRuntime} from "../lib/desktop-runtime.js";
import {DesktopApiError} from "../lib/desktop-api-client.js";
import {canReadDesktopCustomers,canEditDesktopCustomers,verifiedCustomerDirectory,verifiedCustomerDetail,validCustomerRecord,normalizeDesktopContact,type CustomerRecord,type CustomerDetail,type CustomerActor} from "../lib/customer-directory.js";
import {fmtMoneyMinor} from "../lib/format.js";
import {IconRefresh,IconUserPlus,IconClose,IconSearch} from "../components/icons.js";
type Draft={name:string;phone:string;email:string};
export function CustomerDirectory({runtime,ready,online}:{runtime:DesktopRuntime;ready:DesktopReadyState;online:boolean}){
 const actor:CustomerActor={userId:ready.user.id,businessId:ready.business.id,role:ready.membership.role,staffId:ready.membership.staffId};
 const actorKey=JSON.stringify(actor),currency=ready.business.currencyCode,read=canReadDesktopCustomers(actor.role),write=canEditDesktopCustomers(actor.role);
 const [query,setQuery]=useState(""),[filter,setFilter]=useState("all"),[revision,setRevision]=useState(0);
 const [result,setResult]=useState<{key:string;rows:CustomerRecord[]}|null>(null),[error,setError]=useState<string|null>(null);
 const [selected,setSelected]=useState<string|null>(null),[detail,setDetail]=useState<CustomerDetail|null>(null),[detailError,setDetailError]=useState("");
 const [draft,setDraft]=useState<Draft|null>(null),[mode,setMode]=useState<"create"|"edit"|null>(null),[saving,setSaving]=useState(false),[uncertain,setUncertain]=useState(false),[notice,setNotice]=useState("");
 const listSeq=useRef(0),detailSeq=useRef(0),lock=useRef(false),alive=useRef(true);
 const key=JSON.stringify([actorKey,query,revision]);
 function sameActor(){
  const active=runtime.getCurrentReadyState();
  return !!active&&active.user.id===actor.userId&&active.business.id===actor.businessId&&active.membership.role===actor.role&&active.membership.staffId===actor.staffId&&active.branch.id===ready.branch.id;
 }
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;++detailSeq.current;};},[]);
 useEffect(()=>{
  const token=++listSeq.current;
  if(!online||!read)return;
  const timer=window.setTimeout(()=>{void runtime.api.getCustomerDirectory(actor,query).then(raw=>{
   if(!sameActor()||!verifiedCustomerDirectory(raw))throw Error("Customer directory evidence invalid");
   if(token===listSeq.current)setResult({key,rows:raw.customers});
  }).catch(()=>{if(token===listSeq.current)setError(key);});},250);
  return()=>{window.clearTimeout(timer);++listSeq.current;};
 },[runtime,key,read,online]);
 async function open(id:string){
  if(lock.current||!read||!online)return;
  const token=++detailSeq.current;setSelected(id);setDetail(null);setDetailError("");setMode(null);setDraft(null);
  try{const raw=await runtime.api.getCustomerDetails(actor,id);if(!sameActor()||!verifiedCustomerDetail(raw,id,currency))throw Error("Customer details invalid");if(token===detailSeq.current)setDetail(raw);}
  catch{if(token===detailSeq.current)setDetailError("Could not verify customer details.");}
 }
 function close(){
  if(lock.current)return;++detailSeq.current;setSelected(null);setDetail(null);setMode(null);setDraft(null);setDetailError("");
 }
 function create(){
  if(!write||!online||lock.current||uncertain)return;
  close();setMode("create");setDraft({name:"",phone:"",email:""});
 }
 async function save(){
  if(!draft||!mode||!write||!online||lock.current||!sameActor()||(mode==="create"&&uncertain))return;
  let contact;try{contact=normalizeDesktopContact(draft);}catch(e){setDetailError(e instanceof Error?e.message:"Check contact details.");return;}
  if(mode==="edit"&&!detail)return;
  const token=detailSeq.current,operation=mode;
  lock.current=true;setSaving(true);setDetailError("");
  try{
   const raw=operation==="create"?await runtime.api.createCustomerContact(actor,contact):await runtime.api.updateCustomerContact(actor,detail!.customer.id,contact,detail!.customer.updatedAt);
   if(!sameActor()||!validCustomerRecord(raw.customer)||(operation==="edit"&&raw.customer.id!==detail!.customer.id))throw Error("Customer save evidence invalid");
   if(!alive.current||token!==detailSeq.current)return;
   setMode(null);setDraft(null);setDetail(null);setSelected(null);setQuery("");setFilter("all");setRevision(n=>n+1);
   setNotice(operation==="create"?"Customer created.":"Customer contact updated.");
  }catch(e){
   if(!alive.current||token!==detailSeq.current)return;
   const rejected=e instanceof DesktopApiError&&[400,403,422].includes(e.statusCode);
   if(operation==="create"&&!rejected){setUncertain(true);setDraft(null);setMode(null);setNotice("Creation could not be confirmed. Refresh and search the directory before starting a replacement.");setRevision(n=>n+1);}
   else if(operation==="edit"){setDraft(null);setMode(null);setDetail(null);setDetailError("Update could not be confirmed. Reload customer details before editing again.");setRevision(n=>n+1);}
   else setDetailError("The server rejected the contact. Review the form.");
  }finally{lock.current=false;if(alive.current)setSaving(false);}
 }
 const rows=result?.key===key?result.rows:null;
 const filtered=(rows??[]).filter(c=>filter==="all"||filter==="active"&&c.active||filter==="inactive"&&!c.active||filter==="owes"&&c.balanceMinor>0);
 const money=(n:number)=>fmtMoneyMinor(n,currency);
 const date=(s:string)=>new Intl.DateTimeFormat("en-GB",{dateStyle:"medium",timeStyle:"short",timeZone:ready.branch.timezone}).format(new Date(s));
 return <div className="dsk-screen">
  <div className="dsk-screen__head"><div><div className="dsk-screen__eyebrow">Business-wide directory</div><h1 className="dsk-screen__title">Customers</h1><p className="dsk-screen__subtitle">Contact details and recorded credit ledger balances. Balances span the business, not just this branch.</p></div><div className="dsk-screen__actions"><button type="button" className="dsk-btn dsk-btn--outline" disabled={!online||!read||saving} onClick={()=>{close();setRevision(n=>n+1);}}><IconRefresh width={16} height={16}/>Refresh</button><button type="button" className="dsk-btn dsk-btn--gold" disabled={!online||!write||saving||uncertain} onClick={create}><IconUserPlus width={16} height={16}/>Add customer</button></div></div>
  {notice&&<p role="status">{notice}</p>}
  {!online?<p>Connect online to view customer records. No sample balances are substituted.</p>:!read?<p>Your role cannot access the customer directory.</p>:<>
   <div className="dsk-cmdbar"><div className="dsk-cmdbar__search"><IconSearch className="dsk-cmdbar__search-icon"/><input className="dsk-cmdbar__search-input" type="search" aria-label="Search customer directory" placeholder="Name, phone or email" maxLength={160} value={query} onChange={e=>{close();setQuery(e.target.value);}} disabled={saving}/></div><label>Status <select aria-label="Customer status" value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">All</option><option value="active">Active</option><option value="inactive">Inactive</option><option value="owes">Owes balance</option></select></label></div>
   {error===key?<p role="alert">Customer directory unavailable. Refresh to retry.</p>:rows===null?<p role="status">Loading customer records…</p>:<>
    <p className="dsk-text-muted">{filtered.length} displayed of {rows.length} returned matches. Search reaches the server; maximum 200 per query. No total across the business is inferred from this list.</p>
    {uncertain&&<button type="button" className="dsk-btn dsk-btn--outline" onClick={()=>{setUncertain(false);setNotice("Directory reviewed. A new contact can now be entered.");}}>I checked the directory for the previous customer</button>}
    {filtered.length===0?<p>No matching customers.</p>:<div className="dsk-table__wrap"><table className="dsk-table"><thead><tr><th>Name</th><th>Contact</th><th>Ledger balance</th><th>Credit limit</th><th>Status</th></tr></thead><tbody>{filtered.map(c=><tr key={c.id}><td><button type="button" className="dsk-btn dsk-btn--ghost" disabled={saving} onClick={()=>void open(c.id)}>{c.name}</button></td><td>{c.phone??"—"}<div>{c.email??"—"}</div></td><td>{money(c.balanceMinor)}</td><td>{c.creditLimitMinor===null?"Not enabled":money(c.creditLimitMinor)}</td><td>{c.active?"Active":"Inactive"}</td></tr>)}</tbody></table></div>}
   </>}
  </>}
  {(selected||mode==="create")&&<div className="dsk-dialog-overlay"><div className="dsk-dialog dsk-dialog--lg" role="dialog" aria-modal="true" aria-labelledby="customer-detail-heading">
   <div className="dsk-dialog__head"><h2 id="customer-detail-heading" className="dsk-dialog__title">{mode==="create"?"Add customer":detail?.customer.name??"Customer details"}</h2><button type="button" className="dsk-dialog__close" disabled={saving} aria-label="Close customer details" onClick={close}><IconClose width={16} height={16}/></button></div>
   <div className="dsk-dialog__body">
    {detailError&&<p role="alert">{detailError}</p>}
    {draft&&mode?<form onSubmit={e=>{e.preventDefault();void save();}}><label>Name <input className="dsk-input" required maxLength={160} value={draft.name} disabled={saving} onChange={e=>setDraft({...draft,name:e.target.value})}/></label><label>Phone <input className="dsk-input" maxLength={40} value={draft.phone} disabled={saving} onChange={e=>setDraft({...draft,phone:e.target.value})}/></label><label>Email <input className="dsk-input" type="email" maxLength={254} value={draft.email} disabled={saving} onChange={e=>setDraft({...draft,email:e.target.value})}/></label><button type="submit" className="dsk-btn dsk-btn--gold" disabled={saving}>{saving?"Saving…":"Save contact"}</button></form>:detail?<><p>{detail.customer.phone??"No phone"} · {detail.customer.email??"No email"}</p><p>Recorded balance: <strong>{money(detail.customer.balanceMinor)}</strong></p><p>Credit terms: {detail.customer.creditTermsDays} days · Limit: {detail.customer.creditLimitMinor===null?"Not enabled":money(detail.customer.creditLimitMinor)}</p>
     {write&&<button type="button" className="dsk-btn dsk-btn--outline" onClick={()=>{setMode("edit");setDraft({name:detail.customer.name,phone:detail.customer.phone??"",email:detail.customer.email??""});}}>Edit contact</button>}
     <h3>Credit obligations</h3><div className="dsk-table__wrap"><table className="dsk-table"><thead><tr><th>Due date</th><th>Original</th><th>Outstanding</th></tr></thead><tbody>{detail.obligations.map(o=><tr key={o.id}><td>{date(o.dueAt)}</td><td>{money(o.originalMinor)}</td><td>{money(o.openMinor)}</td></tr>)}</tbody></table></div>
     <h3>Latest ledger entries (up to 100)</h3><div className="dsk-table__wrap"><table className="dsk-table"><thead><tr><th>Date</th><th>Entry</th><th>Balance change</th></tr></thead><tbody>{detail.ledger.map(l=><tr key={l.id}><td>{date(l.occurredAt)}</td><td>{l.entryType.replaceAll("_"," ")}</td><td>{money(l.balanceDeltaMinor)}</td></tr>)}</tbody></table></div><p className="dsk-text-muted">Ledger entries cannot be edited here. Payment posting and credit controls use separate authorized workflows.</p>
    </>:!detailError?<p role="status">Loading customer…</p>:selected&&<button type="button" className="dsk-btn dsk-btn--outline" onClick={()=>void open(selected)}>Reload customer</button>}
   </div><div className="dsk-dialog__foot"><button type="button" className="dsk-btn dsk-btn--outline" disabled={saving} onClick={close}>Close</button></div>
  </div></div>}
 </div>;
}
