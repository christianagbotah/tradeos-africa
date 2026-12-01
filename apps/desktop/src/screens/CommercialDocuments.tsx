import {useEffect,useRef,useState} from "react";
import type {DesktopRuntime,DesktopReadyState} from "../lib/desktop-runtime.js";
import {canReadDocuments,documentShareable,type CommercialDocument,type DocumentSummary} from "../lib/commercial-documents.js";
import {fmtMoneyMinor} from "../lib/format.js";
import {AccessState} from "../components/AccessState.js";
import {IconRefresh,IconSearch,IconReceipt,IconPrinter} from "../components/icons.js";
type Props={runtime:DesktopRuntime|null;ready:DesktopReadyState|null;online:boolean;demoMode:boolean;onSignIn:()=>void};
export function CommercialDocuments({runtime,ready,online,demoMode,onSignIn}:Props){
 if(demoMode)return <div className="dsk-screen"><h1>Quotes &amp; proformas</h1><p>Sign in to a real business to view commercial documents. No sample documents are shown.</p></div>;
 if(!runtime||!ready)return <AccessState kind="sign-in-required" onSignIn={onSignIn}/>;
 if(!canReadDocuments(ready.membership.role))return <div className="dsk-screen"><h1>Quotes &amp; proformas</h1><p>Your current role cannot access commercial documents.</p></div>;
 if(!online)return <div className="dsk-screen"><h1>Quotes &amp; proformas</h1><p>Connect online to retrieve the current documents and official PDFs.</p></div>;
 return <Directory runtime={runtime} ready={ready}/>;
}
function Directory({runtime,ready}:{runtime:DesktopRuntime;ready:DesktopReadyState}){
 const scope={businessId:ready.business.id,branchId:ready.branch.id,currencyCode:ready.business.currencyCode};
 const actor={userId:ready.user.id,businessId:scope.businessId,role:ready.membership.role,staffId:ready.membership.staffId};
 const key=JSON.stringify([actor.userId,scope.businessId,scope.branchId,actor.role,actor.staffId]);
 const current=()=>{const r=runtime.getCurrentReadyState();return !!r&&JSON.stringify([r.user.id,r.business.id,r.branch.id,r.membership.role,r.membership.staffId])===key;};
 const [rows,setRows]=useState<DocumentSummary[]|null>(null),[selected,setSelected]=useState<CommercialDocument|null>(null),[query,setQuery]=useState(""),[kind,setKind]=useState("ALL"),[status,setStatus]=useState("ALL"),[error,setError]=useState(""),[loading,setLoading]=useState(false),[revision,setRevision]=useState(0),[detailBusy,setDetailBusy]=useState(false);
 const seq=useRef(0),detailSeq=useRef(0);
 useEffect(()=>{
  const n=++seq.current;setRows(null);setLoading(true);setError("");
  void runtime.api.getCommercialDocuments(actor,scope).then(result=>{if(n===seq.current&&current())setRows(result);}).catch(()=>{if(n===seq.current)setError("Could not verify this branch’s document directory. Refresh to try again.");}).finally(()=>{if(n===seq.current)setLoading(false);});
  return()=>{++seq.current;};
 },[runtime,key,revision]);
 useEffect(()=>()=>{++detailSeq.current;},[]);
 const filtered=(rows??[]).filter(r=>(kind==="ALL"||r.kind===kind)&&(status==="ALL"||r.status===status)&&(r.documentNumber+" "+r.customerName).toLowerCase().includes(query.trim().toLowerCase()));
 async function open(id:string){
  const n=++detailSeq.current;setSelected(null);setDetailBusy(true);setError("");
  try{const result=await runtime.api.getCommercialDocument(actor,scope,id);if(n===detailSeq.current&&current())setSelected(result);}
  catch{if(n===detailSeq.current)setError("Could not verify the document for this branch.");}
  finally{if(n===detailSeq.current)setDetailBusy(false);}
 }
 function refresh(){++detailSeq.current;setSelected(null);setDetailBusy(false);setRevision(v=>v+1);}
 return <div className="dsk-screen">
  <div className="dsk-screen__head"><div><div className="dsk-screen__eyebrow">{ready.branch.name} · Commercial documents</div><h1 className="dsk-screen__title">Quotes &amp; proformas</h1><p className="dsk-screen__subtitle">View recorded documents and retrieve branded, server-generated PDFs. Documents do not post sales.</p></div><button type="button" className="dsk-btn dsk-btn--outline" disabled={loading} onClick={refresh}><IconRefresh width={16} height={16}/>Refresh</button></div>
  <div className="dsk-cmdbar"><div className="dsk-cmdbar__search"><IconSearch className="dsk-cmdbar__search-icon"/><input type="search" aria-label="Search documents" className="dsk-cmdbar__search-input" placeholder="Document number or customer" value={query} maxLength={160} onChange={e=>setQuery(e.target.value)}/></div><label>Type <select value={kind} onChange={e=>setKind(e.target.value)}><option value="ALL">All</option><option value="QUOTATION">Quotation</option><option value="PROFORMA">Proforma</option></select></label><label>Status <select value={status} onChange={e=>setStatus(e.target.value)}><option value="ALL">All</option><option value="DRAFT">Draft</option><option value="ISSUED">Issued</option><option value="CANCELLED">Cancelled</option></select></label></div>
  {error&&<p role="alert">{error}</p>}
  {detailBusy&&<p role="status">Verifying document details…</p>}
  {selected&&<section className="dsk-card" key={selected.id+selected.updatedAt}><div className="dsk-card__head"><div><h3>{selected.documentNumber}</h3><p>{selected.kind==="PROFORMA"?"Proforma invoice":"Quotation"} · {selected.status}</p></div><div>{runtime.api.managedDocumentLogo(selected.companyLogoUrl)&&<img src={runtime.api.managedDocumentLogo(selected.companyLogoUrl)!} alt="Company logo" style={{width:112,height:64,objectFit:"contain"}}/>}<button type="button" className="dsk-btn dsk-btn--outline" onClick={()=>{++detailSeq.current;setSelected(null);}}>Close</button></div></div>
   <p><strong>{selected.customerName}</strong> {selected.customerPhone??""} {selected.customerEmail??""}</p><p>Expiry: {selected.expiresAt?new Date(selected.expiresAt).toLocaleDateString("en-GH"):"Not specified"}</p>
   <div className="dsk-table__wrap"><table className="dsk-table"><thead><tr><th>Item</th><th>Quantity / unit</th><th data-num>Unit net</th><th data-num>Tax</th><th data-num>Total</th></tr></thead><tbody>{selected.lines.map(l=><tr key={l.id}><td>{l.itemName}</td><td>{l.quantity} {l.saleUnitCode}</td><td data-num>{fmtMoneyMinor(l.unitNetMinor,scope.currencyCode)}</td><td data-num>{fmtMoneyMinor(l.lineTaxMinor,scope.currencyCode)}</td><td data-num>{fmtMoneyMinor(l.lineTotalMinor,scope.currencyCode)}</td></tr>)}</tbody></table></div>
   <p>Subtotal {fmtMoneyMinor(selected.subtotalMinor,scope.currencyCode)} · Tax {fmtMoneyMinor(selected.taxMinor,scope.currencyCode)}</p><h3>Total {fmtMoneyMinor(selected.totalMinor,scope.currencyCode)}</h3>{selected.notes&&<p style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{selected.notes}</p>}
   <DocumentPdf document={selected} load={async(paper,share)=>{if(!current())throw Error("Workspace changed.");const bytes=await runtime.api.downloadCommercialPdf(actor,scope,selected.id,paper,share);if(!current())throw Error("Workspace changed during export.");return bytes;}}/>
  </section>}
  {loading?<p role="status">Loading documents…</p>:rows&&<><p>{filtered.length} displayed · latest {rows.length} branch records. Filters apply to the loaded list.{rows.length===100?" Older records are not included.":""}</p>{filtered.length===0?<div className="dsk-empty"><IconReceipt width={32} height={32}/><p>No matching documents.</p></div>:<div className="dsk-table__wrap"><table className="dsk-table"><thead><tr><th>Document</th><th>Customer</th><th>Type</th><th>Status</th><th data-num>Total</th><th>Updated</th></tr></thead><tbody>{filtered.map(d=><tr key={d.id}><td><button className="dsk-btn dsk-btn--ghost" type="button" onClick={()=>void open(d.id)}>{d.documentNumber}</button></td><td>{d.customerName}</td><td>{d.kind==="PROFORMA"?"Proforma":"Quotation"}</td><td>{d.status}</td><td data-num>{fmtMoneyMinor(d.totalMinor,d.currencyCode)}</td><td>{new Date(d.updatedAt).toLocaleDateString("en-GH")}</td></tr>)}</tbody></table></div>}</>}
 </div>;
}
function DocumentPdf({document:doc,load}:{document:CommercialDocument;load:(paper:"A5"|"80mm"|"58mm",share:boolean)=>Promise<Uint8Array>}){
 const [paper,setPaper]=useState<"A5"|"80mm"|"58mm">("A5"),[busy,setBusy]=useState(false),[notice,setNotice]=useState("");
 const lock=useRef(false),live=useRef(true);
 useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
 async function download(share:boolean){
  if(lock.current||share&&!documentShareable(doc))return;
  lock.current=true;setBusy(true);setNotice("");
  try{const bytes=await load(paper,share);if(!live.current)return;const buffer=new ArrayBuffer(bytes.byteLength);new Uint8Array(buffer).set(bytes);const url=URL.createObjectURL(new Blob([buffer],{type:"application/pdf"}));const a=window.document.createElement("a");try{a.href=url;a.download="TradeOS-"+doc.kind+"-"+doc.id.slice(0,8)+"-"+paper+".pdf";window.document.body.appendChild(a);a.click();setNotice("PDF handed to the download manager. Open it to print or, for an issued unexpired document, share with your customer.");}finally{a.remove();window.setTimeout(()=>URL.revokeObjectURL(url),30000);}}
  catch{if(live.current)setNotice("Official PDF could not be verified. Refresh and try again.");}finally{lock.current=false;if(live.current)setBusy(false);}
 }
 return <div><label>Paper <select value={paper} disabled={busy} onChange={e=>{const value=e.target.value;if(value==="A5"||value==="80mm"||value==="58mm")setPaper(value);}}><option value="A5">A5</option><option value="80mm">80 mm</option><option value="58mm">58 mm</option></select></label><button type="button" className="dsk-btn dsk-btn--outline" disabled={busy} onClick={()=>void download(false)}><IconPrinter width={16} height={16}/>{busy?"Preparing…":"Download PDF"}</button><button type="button" className="dsk-btn dsk-btn--gold" disabled={busy||!documentShareable(doc)} onClick={()=>void download(true)}>Prepare customer PDF</button><p>Only issued, unexpired documents qualify for customer sharing. Downloading does not send an email or confirm printing.</p>{notice&&<p role="status">{notice}</p>}</div>;
}
