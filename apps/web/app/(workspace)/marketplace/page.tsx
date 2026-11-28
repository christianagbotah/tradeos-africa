"use client";
import {useState,useRef,type FormEvent} from "react";
import Link from "next/link";
import {MARKETPLACE_CATEGORIES,type MerchantStorefront,type MerchantStorefrontResponse} from "@tradeos/contracts";
import {useWorkspace} from "../../components/workspace/use-workspace";
import {useApiFetch} from "../../../lib/use-api-fetch";
import {getOfflineQueue} from "../../../lib/offline-sync";
import {readApiErrorMessage} from "../../../lib/auth-fetch";
import styles from "../../near-me/near-me.module.css";
type Catalog={items:{id:string;name:string;active:boolean;units:{code:string;label:string;canSell:boolean;defaultSalePriceMinor:number|null}[]}[]};
export default function MerchantMarketplace(){
 const {session,role}=useWorkspace();
 if(!session||role!=="OWNER")return <p role="alert">Only the business owner can manage public storefronts.</p>;
 return <StorefrontWorkspace key={[session.businessId,session.branchId,session.staffId].join(":")}/>;
}
function StorefrontWorkspace(){
 const {session,queue}=useWorkspace();
 const scope=session?"?businessId="+encodeURIComponent(session.businessId)+"&branchId="+encodeURIComponent(session.branchId):null;
 const store=useApiFetch<MerchantStorefrontResponse>(scope&&queue.online?"/v1/marketplace/merchant/storefront"+scope:null);
 const catalog=useApiFetch<Catalog>(scope&&queue.online?"/v1/catalog/items?businessId="+encodeURIComponent(session!.businessId):null);
 return <main className={styles.page}><header><h1>Online storefront</h1><p>Choose exactly what customers can see. Private business records remain private.</p><div className={styles.actions}><Link href="/marketplace/requests">Customer pickup requests →</Link><Link href="/marketplace/delivery-quotes">Delivery quotations →</Link><Link href="/marketplace/delivery-orders">Delivery order requests →</Link><Link href="/marketplace/delivery">Delivery personnel →</Link></div></header>
  {!queue.online?<p className={styles.notice}>Connect to manage publication. Offline sales are unaffected.</p>:store.loading||catalog.loading?<p role="status">Loading storefront…</p>:store.error||catalog.error||!store.data||!catalog.data?<p role="alert" className={styles.notice}>Storefront management is unavailable. {store.error||catalog.error} <button onClick={()=>{store.refetch();catalog.refetch();}}>Retry</button></p>:
  <Editor key={store.data.storefront?.revision??0} current={store.data.storefront} items={catalog.data.items} scope={scope!} onSaved={value=>store.setData({storefront:value})}/>}
 </main>;
}
function Editor({current,items,scope,onSaved}:{current:MerchantStorefront|null;items:Catalog["items"];scope:string;onSaved:(s:MerchantStorefront)=>void}){
 const {session,role,queue}=useWorkspace();
 const [name,setName]=useState(current?.name??""),[category,setCategory]=useState(current?.category??"FOOD"),[locality,setLocality]=useState(current?.locality??""),[description,setDescription]=useState(current?.description??"");
 const [pickup,setPickup]=useState(current?.pickup??true),[delivery,setDelivery]=useState(current?.delivery??false),[visit,setVisit]=useState(current?.visit??false);
 const [chosen,setChosen]=useState(()=>new Set(current?.units.map(u=>u.itemId+":"+u.unitCode)??[]));
 const [locationConsent,setLocationConsent]=useState(false),[lat,setLat]=useState(current?.location?.latitude.toString()??""),[lon,setLon]=useState(current?.location?.longitude.toString()??"");
 const [consent,setConsent]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const guard=useRef(false);
 const options=items.filter(i=>i.active).flatMap(i=>i.units.filter(u=>u.canSell&&u.defaultSalePriceMinor!==null).map(u=>({key:i.id+":"+u.code,itemId:i.id,unitCode:u.code,name:i.name,label:u.label,price:u.defaultSalePriceMinor!})));
 const valid=options.filter(u=>chosen.has(u.key));
 const stale=chosen.size!==valid.length;
 const coordinatesValid=!locationConsent||(lat.trim()!==""&&lon.trim()!==""&&Number.isFinite(Number(lat))&&Math.abs(Number(lat))<=90&&Number.isFinite(Number(lon))&&Math.abs(Number(lon))<=180);
 const ready=coordinatesValid&&!!name.trim()&&!!locality.trim()&&(pickup||delivery||visit)&&!stale&&chosen.size<=100&&queue.online&&!busy;
 async function save(action:"draft"|"submit"|"pause"){
  if(guard.current||!session||role!=="OWNER"||!queue.online)return;
  if(action==="pause"?!current:!ready||(action==="submit"&&(!consent||!valid.length)))return;
  const stored=getOfflineQueue().sessions.load();
  if(!stored||stored.businessId!==session.businessId||stored.branchId!==session.branchId||stored.staffId!==session.staffId||stored.clientId!==session.clientId||stored.role!=="OWNER"){setError("Workspace changed. Refresh before saving.");return;}
  guard.current=true;setBusy(true);setError("");
  try{
   const path="/v1/marketplace/merchant/storefront";
   const payload=action==="pause"?{expectedRevision:current!.revision}:{expectedRevision:current?.revision??0,name,category,locality,description,pickup,delivery,visit,units:valid.map(({itemId,unitCode})=>({itemId,unitCode})),submitForReview:action==="submit",location:locationConsent?{latitude:Number(lat),longitude:Number(lon),publicLocationConsent:true}:null};
   const res=await getOfflineQueue().authenticatedFetch(path+(action==="pause"?"/pause":"")+scope,{method:action==="pause"?"POST":"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
   if(!res.ok)throw Error(await readApiErrorMessage(res));
   const data=await res.json() as MerchantStorefrontResponse;if(!data.storefront)throw Error("Save acknowledgement unavailable. Refresh before retrying.");
   onSaved(data.storefront);
  }catch(e){setError(e instanceof Error?e.message:"Storefront could not be saved");}
  finally{guard.current=false;setBusy(false);}
 }
 return <form className={styles.card} onSubmit={(e:FormEvent)=>{e.preventDefault();void save("draft");}}>
  <p role="status">Publication status: <strong>{current?.state??"Not created"}</strong></p>
  {current?.state==="PUBLISHED"?<><Link href="/near-me">Browse public storefronts</Link><button type="button" className={styles.secondary} disabled={busy} onClick={()=>void save("pause")}>Pause public listing</button></>:null}
  <p className={styles.notice}>Saving changes removes the previous public listing until a new review is approved. Do not enter private home addresses, customer details or payment credentials.</p>
  <div className={styles.grid}>
   <label className={styles.field}>Public shop name<input required value={name} maxLength={100} onChange={e=>setName(e.target.value)}/></label>
   <label className={styles.field}>Community<input required value={locality} maxLength={100} onChange={e=>setLocality(e.target.value)} placeholder="Community only"/></label>
   <label className={styles.field}>Category<select value={category} onChange={e=>setCategory(e.target.value)}>{MARKETPLACE_CATEGORIES.map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
  </div>
  <label className={styles.field}>Public description<textarea value={description} maxLength={500} onChange={e=>setDescription(e.target.value)} rows={3}/></label>
  <div className={styles.actions}><label><input type="checkbox" checked={pickup} onChange={e=>setPickup(e.target.checked)}/> Pickup</label><label><input type="checkbox" checked={delivery} onChange={e=>setDelivery(e.target.checked)}/> Delivery offered</label><label><input type="checkbox" checked={visit} onChange={e=>setVisit(e.target.checked)}/> Visit</label></div>
  <h2>Optional public pickup area</h2><p className={styles.meta}>Use a safe public commercial or meeting location only. Never publish your private home location. Proximity will be approximate.</p>
  <label><input type="checkbox" checked={locationConsent} onChange={e=>setLocationConsent(e.target.checked)}/> Include my approximate public pickup location in discovery</label>
  {locationConsent?<div className={styles.grid}><label className={styles.field}>Latitude<input inputMode="decimal" value={lat} onChange={e=>setLat(e.target.value)}/></label><label className={styles.field}>Longitude<input inputMode="decimal" value={lon} onChange={e=>setLon(e.target.value)}/></label><button type="button" className={styles.secondary} onClick={()=>{if(!navigator.geolocation){setError("Location unavailable. Enter coordinates manually.");return;}navigator.geolocation.getCurrentPosition(p=>{setLat(String(p.coords.latitude));setLon(String(p.coords.longitude));},()=>setError("Location permission unavailable. Enter a public pickup point manually."),{enableHighAccuracy:false,timeout:10000,maximumAge:0});}}>Use current public pickup location</button></div>:null}
  <h2>Products and services to publish ({chosen.size}/100)</h2>
  {stale?<p className={styles.notice}>Some previously selected units are no longer sellable. <button type="button" onClick={()=>setChosen(new Set(valid.map(u=>u.key)))}>Remove unavailable selections</button></p>:null}
  <div className={styles.choices}>{options.map(u=><label key={u.key}><input type="checkbox" checked={chosen.has(u.key)} disabled={busy||(!chosen.has(u.key)&&chosen.size>=100)} onChange={e=>setChosen(prev=>{const next=new Set(prev);if(e.target.checked)next.add(u.key);else next.delete(u.key);return next;})}/><span>{u.name} · {u.label} — {session?.currencyCode==="GHS"?"₵":(session?.currencyCode??"")+" "}{(u.price/100).toFixed(2)}</span></label>)}</div>
  {!options.length?<p>No sellable catalog units. Add prices in Catalog first.</p>:null}
  <label><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/> I approve publication of these details and selected prices after platform review.</label>
  {error?<p role="alert" className={styles.notice}>{error}</p>:null}
  <div className={styles.actions}><button className={styles.secondary} disabled={!ready} type="submit">Save draft</button><button className={styles.primary} disabled={!ready||!consent||!valid.length} type="button" onClick={()=>void save("submit")}>{busy?"Saving…":"Submit for review"}</button></div>
 </form>;
}
