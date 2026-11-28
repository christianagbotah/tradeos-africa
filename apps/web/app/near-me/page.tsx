"use client";
import {useEffect,useRef,useState,type FormEvent} from "react";
import Link from "next/link";
import {MARKETPLACE_CATEGORIES,type MarketplaceSearchResponse,type MarketplaceDetailResponse,type PublicStorefront} from "@tradeos/contracts";
import styles from "./near-me.module.css";
import {PickupPanel} from "./pickup-panel";
const categoryName=(key:string)=>MARKETPLACE_CATEGORIES.find(([id])=>id===key)?.[1]??"Local business";
const price=(minor:number,currency:string)=>currency==="GHS"?"₵"+(minor/100).toLocaleString("en-GH",{minimumFractionDigits:2,maximumFractionDigits:2}):currency+" "+(minor/100).toFixed(2);
const fulfilment=(s:PublicStorefront)=>[s.pickup?"Pickup":null,s.delivery?"Delivery offered":null,s.visit?"Visit":null].filter(Boolean).join(" · ");
export default function NearMe(){
 const [term,setTerm]=useState(""),[locality,setLocality]=useState(""),[category,setCategory]=useState("");
 const [filters,setFilters]=useState({term:"",locality:"",category:""}),[rows,setRows]=useState<PublicStorefront[]>([]),[cursor,setCursor]=useState<string|null>(null);
 const [radius,setRadius]=useState(5),[nearbyMode,setNearbyMode]=useState(false),[locating,setLocating]=useState(false);
 const [loading,setLoading]=useState(true),[error,setError]=useState(""),[detail,setDetail]=useState<MarketplaceDetailResponse|null>(null),[detailBusy,setDetailBusy]=useState(false);
 const detailId=useRef<string|null>(null);detailId.current=detail?.storefront.id??null;
 const request=useRef(0),detailRequest=useRef(0),controller=useRef<AbortController|null>(null),detailController=useRef<AbortController|null>(null);
 async function search(next:typeof filters,after?:string){
  const generation=++request.current;controller.current?.abort();const abort=new AbortController();controller.current=abort;
  setNearbyMode(false);setLocating(false);setLoading(true);setError("");if(!after){setRows([]);setCursor(null);}
  try{
   const q=new URLSearchParams();if(next.term.trim())q.set("search",next.term.trim());if(next.locality.trim())q.set("locality",next.locality.trim());if(next.category)q.set("category",next.category);if(after)q.set("after",after);
   const res=await fetch("/v1/marketplace/storefronts?"+q,{cache:"no-store",credentials:"omit",signal:abort.signal});
   if(res.status===404)throw Error("Local discovery is not available in this environment yet.");
   if(!res.ok)throw Error("Could not load local businesses. Try again.");
   const data=await res.json() as MarketplaceSearchResponse;
   if(generation!==request.current)return;
   setRows(previous=>after?[...previous,...data.storefronts.filter(s=>!previous.some(p=>p.id===s.id))]:data.storefronts);setCursor(data.nextCursor);
  }catch(e){if(generation===request.current&&!abort.signal.aborted)setError(e instanceof Error?e.message:"Discovery unavailable");}
  finally{if(generation===request.current)setLoading(false);}
 }
 useEffect(()=>{void search({term:"",locality:"",category:""});return()=>{request.current++;detailRequest.current++;controller.current?.abort();detailController.current?.abort();};},[]);
 function nearby(){
  if(!navigator.geolocation){setError("Location is unavailable. Search by community instead.");return;}
  controller.current?.abort();const generation=++request.current;setLocating(true);setError("");
  navigator.geolocation.getCurrentPosition(async position=>{
   if(generation!==request.current)return;setLocating(false);setLoading(true);setRows([]);setCursor(null);
   const abort=new AbortController();controller.current=abort;
   try{
    const res=await fetch("/v1/marketplace/nearby",{method:"POST",headers:{"Content-Type":"application/json"},credentials:"omit",cache:"no-store",signal:abort.signal,body:JSON.stringify({latitude:position.coords.latitude,longitude:position.coords.longitude,radiusKm:radius,...(category?{category}:{}),...(term.trim()?{search:term.trim()}: {})})});
    if(!res.ok)throw Error("Nearby search unavailable. Search by community instead.");
    const data=await res.json() as MarketplaceSearchResponse;if(generation!==request.current)return;
    setNearbyMode(true);setRows(data.storefronts);
   }catch(e){if(generation===request.current&&!abort.signal.aborted)setError(e instanceof Error?e.message:"Nearby search unavailable.");}
   finally{if(generation===request.current)setLoading(false);}
  },()=>{if(generation===request.current){setLocating(false);setLoading(false);setError("Location permission unavailable. Search by community instead.");}},{enableHighAccuracy:false,timeout:10000,maximumAge:0});
 }
 function submit(e:FormEvent){e.preventDefault();const next={term,locality,category};setFilters(next);void search(next);}
 function closeDetail(){detailId.current=null;detailRequest.current++;detailController.current?.abort();setDetail(null);setDetailBusy(false);}
 async function open(s:PublicStorefront){
  detailId.current=null;
  const generation=++detailRequest.current;detailController.current?.abort();const abort=new AbortController();detailController.current=abort;
  setDetailBusy(true);setDetail(null);setError("");
  try{
   const res=await fetch("/v1/marketplace/storefronts/"+encodeURIComponent(s.id),{cache:"no-store",credentials:"omit",signal:abort.signal});
   if(!res.ok)throw Error("This storefront is no longer available.");
   const data=await res.json() as MarketplaceDetailResponse;if(generation===detailRequest.current)setDetail(data);
  }catch(e){if(generation===detailRequest.current&&!abort.signal.aborted)setError(e instanceof Error?e.message:"Could not load storefront");}
  finally{if(generation===detailRequest.current)setDetailBusy(false);}
 }
 async function refreshStock(storeId:string){
  if(detailId.current!==storeId)return;
  const generation=++detailRequest.current;detailController.current?.abort();const abort=new AbortController();detailController.current=abort;
  try{const res=await fetch("/v1/marketplace/storefronts/"+encodeURIComponent(storeId),{cache:"no-store",credentials:"omit",signal:abort.signal});if(!res.ok)throw Error("Could not verify current stock. Reopen the storefront.");const data=await res.json() as MarketplaceDetailResponse;if(generation===detailRequest.current&&detailId.current===storeId)setDetail(data);}
  catch(e){if(generation===detailRequest.current&&!abort.signal.aborted)setError(e instanceof Error?e.message:"Stock refresh failed.");}
 }
 return <main className={styles.page}>
  <header className={styles.header}><Link href="/" className={styles.brand}>TradeOS Africa</Link><span className={styles.tag}>Near Me · Pilot</span></header>
  <section className={styles.hero}><span>Discover local businesses</span><h1>Everything nearby.</h1><p>Find food, shops and everyday services in your community.</p></section>
  {detail?<section className={styles.card} aria-label="Storefront">
   <button className={styles.secondary} onClick={closeDetail}>← Back to businesses</button>
   <p className={styles.meta}>{categoryName(detail.storefront.category)} · {detail.storefront.locality}</p><h2>{detail.storefront.name}</h2><p>{detail.storefront.description}</p><p className={styles.meta}>{fulfilment(detail.storefront)}</p>
   <h3>Published products &amp; services</h3>
   {!detail.units.length?<p>No current published prices. Check again later.</p>:<ul className={styles.menu}>{detail.units.map(u=><li key={u.id}><div><strong>{u.name}</strong><small>{u.unitLabel}{u.kind==="SERVICE"?"":u.availableQuantity==null?" · Availability unverified":u.availableQuantity===0?" · Out of stock":" · "+(u.availableQuantity===99?"99+ available (max 99 per request)":u.availableQuantity+" available to order")}</small></div><strong>{price(u.priceMinor,detail.storefront.currencyCode)}</strong></li>)}</ul>}
   <p className={styles.notice}>Listed prices and current orderable quantities. Stock is rechecked before a pickup request is recorded. Payments are not enabled.</p>
  </section>:<>
   <form className={styles.search} onSubmit={submit}>
    <label>Business or product<input value={term} onChange={e=>setTerm(e.target.value)} maxLength={100} placeholder="e.g. Waakye kitchen"/></label>
    <label>Community<input value={locality} onChange={e=>setLocality(e.target.value)} maxLength={100} placeholder="e.g. Adenta"/></label>
    <label>Category<select value={category} onChange={e=>setCategory(e.target.value)}><option value="">All categories</option>{MARKETPLACE_CATEGORIES.map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
    <button className={styles.primary} disabled={loading} type="submit">Search businesses</button>
   </form>
   <div className={styles.categories}>{MARKETPLACE_CATEGORIES.map(([key,label])=><button key={key} type="button" className={styles.chip} aria-pressed={category===key} onClick={()=>{setCategory(key);const next={term,locality,category:key};setFilters(next);void search(next);}}>{label}</button>)}</div>
   <div className={styles.actions}><label className={styles.field}>Nearby radius<select value={radius} onChange={e=>setRadius(Number(e.target.value))}>{[1,3,5,10,25].map(k=><option key={k} value={k}>{k} km</option>)}</select></label><button className={styles.primary} disabled={locating||loading} onClick={nearby}>{locating?"Requesting location…":"Use my location"}</button></div>
   <p className={styles.meta}>Location is requested only when you choose. It is not saved. You can always search by community instead.</p>
   <h2>{nearbyMode?"Businesses near you":"Local businesses"}</h2><p className={styles.meta}>{nearbyMode?"Approximate straight-line proximity, not road or delivery distance.":"Search by business or published product name and community."}</p>
   {loading?<p role="status">Loading businesses…</p>:null}{detailBusy?<p role="status">Opening storefront… <button onClick={closeDetail}>Cancel</button></p>:null}
   {!loading&&!error&&!rows.length?<p className={styles.notice}>No published businesses match this search.</p>:null}
   <div className={styles.grid}>{rows.map(s=><article className={styles.card} key={s.id}><p className={styles.meta}>{categoryName(s.category)} · {s.locality}{s.distanceKm!==undefined?" · "+s.distanceKm.toFixed(1)+" km approx.":""}</p><h3>{s.name}</h3><p>{s.description}</p><small>{fulfilment(s)}</small><button className={styles.secondary} onClick={()=>void open(s)} disabled={detailBusy}>View storefront</button></article>)}</div>
   {cursor?<button className={styles.secondary} onClick={()=>void search(filters,cursor)} disabled={loading}>Load more</button>:null}
  </>}
  {error?<p role="alert" className={styles.notice}>{error}</p>:null}
  <PickupPanel detail={detail} onRefreshStock={id=>void refreshStock(id)}/>
 </main>;
}
