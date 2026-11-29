"use client";

import {useRef,useState} from "react";
import {getOfflineQueue} from "../../../lib/offline-sync";
import {readApiErrorMessage} from "../../../lib/auth-fetch";
import {useWorkspace} from "../workspace/use-workspace";
import {useApiFetch} from "../../../lib/use-api-fetch";
import {Button} from "../ui/button";
import styles from "./business-notification-panel.module.css";

const roles=new Set(["OWNER","ADMIN","MANAGER","ACCOUNTANT"]);
type Scope={businessId:string;branchId:string};
type Feed=Scope&{items:{id:string;eventType:string;occurredAt:string;deliveredAt:string}[]};
type Delivery=Scope&{pending:number;retrying:number;reviewRequired:number;oldestPendingAt:string|null};
const labels:Record<string,string>={
  SALE_COMPLETED:"Sale recorded",PURCHASE_RECEIVED:"Purchase received",
  RETURN_ACCEPTED:"Return recorded",EXCHANGE_COMPLETED:"Exchange recorded",
  EXCHANGE_PROCESSING:"Exchange under review",CUSTOMER_PAYMENT_RECEIVED:"Customer payment recorded",
  SUPPLIER_PAYMENT_CREATED:"Supplier payment recorded",
  MARKETPLACE_PICKUP_REQUESTED:"Marketplace pickup requested",MARKETPLACE_PICKUP_ACKNOWLEDGED:"Pickup request acknowledged",
  MARKETPLACE_PICKUP_DECLINED:"Pickup request declined",MARKETPLACE_PICKUP_CANCELLED:"Pickup request cancelled",MARKETPLACE_PICKUP_STOCK_RESERVED:"Pickup stock held",
};
export function BusinessEventFeedPanel(){
  const {session,role,queue}=useWorkspace();
  const allowed=role!==null&&roles.has(role);
  if(!allowed||!session)return null;
  const scopeKey=[session.businessId,session.branchId,session.staffId,role].join(":");
  return <ActivityPanel key={scopeKey}/>;
}

function ActivityPanel(){
  const {session,queue,role}=useWorkspace();
  const [expanded,setExpanded]=useState(false);
  const params=session&&expanded&&queue.online?
    "businessId="+encodeURIComponent(session.businessId)+"&branchId="+encodeURIComponent(session.branchId):null;
  const feed=useApiFetch<Feed>(params?"/v1/intelligence/activity-feed?"+params:null);
  const status=useApiFetch<Delivery>(params?"/v1/intelligence/activity-feed/status?"+params:null);
  if(!session)return null;
  const inScope=(data:Scope|null)=>!!data&&data.businessId===session.businessId&&data.branchId===session.branchId;
  const delivery=queue.online&&!status.loading&&!status.error&&inScope(status.data)?status.data:null;
  const items=queue.online&&!feed.loading&&!feed.error&&inScope(feed.data)?feed.data?.items:null;
  return <section className="tos-section" aria-label="Recorded business activity">
    <div className="tos-section__head"><h2 className="tos-section__title">Business activity</h2>
      <Button variant="outline" size="sm" disabled={!expanded||!queue.online||feed.loading||status.loading}
        onClick={()=>{feed.refetch();status.refetch();}}>Refresh</Button></div>
    <div className="tos-section__body">
      <details className={styles.panel} open={expanded} onToggle={event=>setExpanded(event.currentTarget.open)}>
        <summary className={styles.summary}><span className={styles.title}>Event delivery</span>
          <span className={styles.count}>{!expanded?"Open to view":delivery?delivery.pending.toLocaleString("en-GH")+" pending":status.loading?"Loading…":"Status unavailable"}</span></summary>
        <div className={styles.body}>
          <p className={styles.intro}>Recorded internal activity only. This is not proof of payment settlement, external message delivery or device synchronization.</p>
          {!expanded?null:!queue.online?<p className={styles.notice}>Connect to view current business activity.</p>:
            status.loading||feed.loading?<p role="status" className={styles.notice}>Loading activity…</p>:
            <>
              {delivery?<p className={styles.notice} role="status">{delivery.pending} awaiting delivery · {delivery.retrying} retrying · {delivery.reviewRequired} need review.
                {delivery.oldestPendingAt?" Oldest pending: "+new Date(delivery.oldestPendingAt).toLocaleString("en-GH")+".":""}</p>:
                <p className={styles.notice} role="status">Delivery status is temporarily unavailable.</p>}
              {delivery&&delivery.reviewRequired>0?<p className={styles.notice}>{role==="OWNER"?"Review failed events below or contact support.":"Ask the business owner to review failed delivery."} Do not repost the original sale or payment.</p>:null}
              {!items?<p className={styles.notice}>Activity is temporarily unavailable.</p>:items.length===0?
                <p className={styles.notice}>No delivered activity yet.</p>:
                <ul className={styles.list}>{items.slice(0,8).map(item=><li key={item.id} className={styles.item}>
                  <div className={styles.itemBody}><div className={styles.itemHeading}><strong>{labels[item.eventType]??"Business event recorded"}</strong></div>
                    <small>{new Date(item.occurredAt).toLocaleString("en-GH",{dateStyle:"medium",timeStyle:"short"})}</small>
                  </div></li>)}</ul>}
            </>}
          {expanded&&role==="OWNER"?<OwnerEventReview params={params} onChanged={()=>{feed.refetch();status.refetch();}}/>:null}
        </div>
      </details>
    </div>
  </section>;
}


type ReviewItem={id:string;eventType:string;occurredAt:string;attemptCount:number;reviewSince:string;canRequeue:boolean};
type ReviewResponse=Scope&{items:ReviewItem[]};

function OwnerEventReview({params,onChanged}:{params:string|null;onChanged:()=>void}){
  const {session,role,queue}=useWorkspace();
  const [open,setOpen]=useState(false);
  const [selected,setSelected]=useState<string|null>(null);
  const [reason,setReason]=useState("");
  const [working,setWorking]=useState(false);
  const guard=useRef(false);
  const [message,setMessage]=useState<{error:boolean;text:string}|null>(null);
  const review=useApiFetch<ReviewResponse>(open&&params&&role==="OWNER"?"/v1/intelligence/activity-feed/review?"+params:null);
  const data=review.data;
  const items=queue.online&&!review.loading&&!review.error&&session&&data&&
    data.businessId===session.businessId&&data.branchId===session.branchId?data.items:null;
  const selectedItem=items?.find(item=>item.id===selected&&item.canRequeue);
  async function requeue(){
    if(!session||role!=="OWNER"||!params||!queue.online||guard.current||!selectedItem||reason.trim().length<10||reason.trim().length>300)return;
    const stored=getOfflineQueue().sessions.load();
    if(!stored||stored.businessId!==session.businessId||stored.branchId!==session.branchId||
      stored.staffId!==session.staffId||stored.clientId!==session.clientId||stored.role!=="OWNER"){
      setMessage({error:true,text:"Your workspace changed. Reopen the review before requesting a retry."});return;
    }
    guard.current=true;setWorking(true);setMessage(null);
    try{
      const response=await getOfflineQueue().authenticatedFetch("/v1/intelligence/activity-feed/review/"+
        encodeURIComponent(selectedItem.id)+"/requeue?"+params,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({reason:reason.trim()})});
      if(!response.ok)throw new Error(await readApiErrorMessage(response));
      const result=await response.json();
      if(result.eventId!==selectedItem.id||result.state!=="RETRY"||result.published!==false)
        throw new Error("Retry acknowledgement could not be verified. Refresh the review before proceeding.");
      setSelected(null);setReason("");
      setMessage({error:false,text:"Retry requested. Delivery has not yet been confirmed."});
    }catch(error){
      setMessage({error:true,text:error instanceof Error?error.message:"Retry request could not be verified."});
    }finally{
      guard.current=false;setWorking(false);review.refetch();onChanged();
    }
  }
  return <details open={open} onToggle={event=>setOpen(event.currentTarget.open)} className={styles.panel}>
    <summary className={styles.summary}><span className={styles.title}>Review failed events</span><span className={styles.count}>Owner only</span></summary>
    {open?<div className={styles.body}>
      <p className={styles.intro}>Inspect the event before requesting one additional bounded delivery cycle. This does not repost a sale, refund or payment. Do not enter customer details in the review reason.</p>
      {message?<p role={message.error?"alert":"status"} className={styles.notice}>{message.text}</p>:null}
      {!queue.online?<p className={styles.notice}>Connect to review failed events.</p>:review.loading?<p role="status" className={styles.notice}>Loading review…</p>:!items?<p role="alert" className={styles.notice}>Review is temporarily unavailable.</p>:!items.length?<p className={styles.notice}>No events currently need review.</p>:
        <ul className={styles.list}>{items.map(item=><li key={item.id} className={styles.item}>
          <div className={styles.itemBody}><div className={styles.itemHeading}><strong>{labels[item.eventType]??"Business event"}</strong></div>
            <p>{item.attemptCount} failed attempts in the previous cycle</p>
            <small>{new Date(item.occurredAt).toLocaleString("en-GH",{dateStyle:"medium",timeStyle:"short"})} · Ref {item.id.slice(0,8)}</small>
            {!item.canRequeue?<p>Additional retry already requested. Contact support.</p>:null}
            {item.canRequeue&&selected===item.id?<div className={styles.body}>
              <label htmlFor={"event-review-"+item.id}>Review reason (10–300 characters)</label>
              <textarea id={"event-review-"+item.id} className={styles.reviewReason} rows={3} maxLength={300}
                value={reason} disabled={working} onChange={event=>setReason(event.target.value)} />
              <div className={styles.actions}>
                <Button size="sm" variant="outline" disabled={working} onClick={()=>{setSelected(null);setReason("");}}>Cancel</Button>
                <Button size="sm" variant="primary" disabled={working||!queue.online||reason.trim().length<10}
                  onClick={()=>{void requeue();}}>{working?"Requesting…":"Confirm retry"}</Button>
              </div>
            </div>:null}
          </div>
          {item.canRequeue&&selected!==item.id?<div className={styles.actions}>
            <Button size="sm" variant="outline" disabled={working} onClick={()=>{setSelected(item.id);setReason("");setMessage(null);}}>Request retry</Button>
          </div>:null}
        </li>)}</ul>}
    </div>:null}
  </details>;
}
