"use client";
import {formatAdminMoney} from "../../components/admin-money";
import {useRef,useState,type FormEvent} from "react";
// Admin runtime intentionally has no shared package dependency.
type MerchantStorefront={id:string;name:string;locality:string;category:string;description:string;revision:number;
 currencyCode:string;pickup:boolean;delivery:boolean;visit:boolean;location?:{latitude:number;longitude:number}|null;
 units:{id:string;name:string;unitLabel:string;priceMinor:number}[]};
import {PageHeader,Section} from "../../components/admin-ui";
import {usePlatformAdminSession,useAdminResource} from "../../components/platform-admin-session";
import {confirmAction} from "../../components/action-dialog";
type Review=MerchantStorefront&{businessId:string;branchId:string};
export default function MarketplaceReviews(){
 const {adminUser}=usePlatformAdminSession();
 if(adminUser?.role!=="SUPER_ADMIN"&&adminUser?.role!=="PLATFORM_ADMIN")return <p role="alert">Platform administrator review role required.</p>;
 return <ReviewQueue key={adminUser.id}/>;
}
function ReviewQueue(){
 const {apiFetch}=usePlatformAdminSession(),resource=useAdminResource<{storefronts:Review[]}>("/api/admin/marketplace/storefronts");
 const [selected,setSelected]=useState<string|null>(null),[reason,setReason]=useState(""),[decision,setDecision]=useState<"APPROVED"|"REJECTED">("APPROVED"),[busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[error,setError]=useState("");
 const guard=useRef(false),row=resource.data?.storefronts.find(s=>s.id===selected);
 async function submit(e:FormEvent){
  e.preventDefault();if(guard.current||!row||resource.loading||reason.trim().length<10)return;
  guard.current=true;setBusy(true);setError("");setNotice("");
  try{
   if(!await confirmAction(decision==="APPROVED"?"Publish only this reviewed storefront and selected catalog units? This does not enable orders or payments.":"Reject this storefront revision?"))return;
   const res=await apiFetch("/api/admin/marketplace/storefronts/"+encodeURIComponent(row.id)+"/review",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({expectedRevision:row.revision,decision,reason:reason.trim()})});
   const data=await res.json();if(!res.ok||!data.storefront)throw Error(data.message??"Review could not be recorded");
   setNotice("Review recorded. Ordering and payments remain disabled.");setSelected(null);setReason("");await resource.reload();
  }catch(e){setError(e instanceof Error?e.message:"Review failed");}finally{guard.current=false;setBusy(false);}
 }
 return <div className="admin-page"><PageHeader eyebrow="Local marketplace" title="Storefront reviews" subtitle="Review explicitly submitted public content and seller-approved catalog prices."/>
  <Section title="Pending storefronts" sub="Inspect content, locality and catalog. Never publish private addresses or sensitive data." actions={<button className="admin-secondary-button" disabled={busy||resource.loading} onClick={()=>void resource.reload()}>Refresh</button>}>
  {resource.loading?<p role="status">Loading reviews…</p>:resource.error?<p role="alert">{resource.error}</p>:!resource.data?.storefronts.length?<p>No pending reviews.</p>:resource.data.storefronts.map(s=><div key={s.id} style={{borderBottom:"1px solid #cbd5e1",padding:"12px 0",display:"flex",gap:12,flexWrap:"wrap",justifyContent:"space-between"}}><span><strong>{s.name}</strong> · {s.locality} · {s.units.length} units</span><button className="admin-secondary-button" disabled={busy} onClick={()=>{setSelected(s.id);setReason("");setNotice("");setError("");}}>Review</button></div>)}
  {row?<form onSubmit={submit} style={{display:"grid",gap:12,marginTop:18}}>
   <h3>{row.name}</h3><p>{row.locality} · {row.category} · Revision {row.revision}</p><p>{row.description}</p>{row.location?<p>Approximate public pickup area: {row.location.latitude}, {row.location.longitude}. Confirm this is a safe commercial or public meeting location.</p>:null}<p>{[row.pickup?"Pickup":null,row.delivery?"Delivery offered":null,row.visit?"Visit":null].filter(Boolean).join(" · ")}</p>
   <ul>{row.units.map(u=><li key={u.id}>{u.name} · {u.unitLabel} · {formatAdminMoney(u.priceMinor,row.currencyCode)}</li>)}</ul>
   <label>Decision<select className="admin-field__input" value={decision} disabled={busy} onChange={e=>setDecision(e.target.value as "APPROVED"|"REJECTED")}><option value="APPROVED">Approve publication</option><option value="REJECTED">Reject</option></select></label>
   <label>Review reason<textarea className="admin-field__input" rows={3} value={reason} maxLength={300} disabled={busy} onChange={e=>setReason(e.target.value)}/></label>
   <div><button className="admin-secondary-button" type="button" disabled={busy} onClick={()=>setSelected(null)}>Cancel</button> <button className="admin-secondary-button" type="submit" disabled={busy||reason.trim().length<10}>Confirm review</button></div>
  </form>:null}
  {notice?<p role="status">{notice}</p>:null}{error?<p role="alert">{error}</p>:null}
  </Section></div>;
}
