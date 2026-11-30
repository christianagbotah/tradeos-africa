"use client";
import {useState} from "react";
import type {SyncReviewResponse} from "@tradeos/contracts";
import {useWorkspace} from "../workspace/use-workspace";
import {useApiFetch} from "../../../lib/use-api-fetch";
import {Button} from "../ui/button";
import styles from "./business-notification-panel.module.css";
export function SyncReviewPanel(){
 const {session,account,role,queue}=useWorkspace();
 const [expanded,setExpanded]=useState(false);
 const allowed=!!session&&!!account&&["OWNER","ADMIN","MANAGER","ACCOUNTANT"].includes(role);
 const path=allowed&&queue.online&&expanded&&session?"/v1/sync/review?"+new URLSearchParams({businessId:session.businessId,branchId:session.branchId}):null;
 const request=useApiFetch<SyncReviewResponse>(path);
 if(!allowed||!session)return null;
 const data=request.data;
 const current=queue.online&&!request.loading&&!request.error&&data?.businessId===session.businessId&&data.branchId===session.branchId&&data.canReplay===false?data:null;
 return <section className="tos-section" aria-label="Offline receipt reconciliation"><div className="tos-section__head"><h2 className="tos-section__title">Offline receipt review</h2>
 <Button variant="outline" size="sm" disabled={!path||request.loading} onClick={request.refetch}>Refresh</Button></div>
 <div className="tos-section__body"><details className={styles.panel} open={expanded} onToggle={e=>setExpanded(e.currentTarget.open)}>
 <summary className={styles.summary}><span className={styles.title}>Unresolved server receipts</span><span className={styles.count}>{!expanded?"Open to view":current?current.pendingCount+" pending":"Status unavailable"}</span></summary>
 {expanded?<div className={styles.body}><p className={styles.intro}>Server-side receipts only; local device queues may contain other pending work. A received receipt is not proof that a transaction failed or posted. Do not submit it again or create a replacement transaction.</p>
 {!queue.online?<p className={styles.notice}>Connect to review server receipts.</p>:request.loading?<p role="status" className={styles.notice}>Loading…</p>:!current?<p role="alert" className={styles.notice}>Review unavailable. Refresh before investigating.</p>:<>
 <p className={styles.notice}>{current.pendingCount} unresolved. {current.truncated?"Showing the oldest 50.":""} {current.oldestReceivedAt?"Oldest: "+new Date(current.oldestReceivedAt).toLocaleString("en-GH"):""}</p>
 {current.items.length?<ul className={styles.list}>{current.items.map(item=><li key={item.id} className={styles.item}><div className={styles.itemBody}><strong>{item.mutationType.replaceAll("_"," ")}</strong><p>{new Date(item.receivedAt).toLocaleString("en-GH")}</p><small style={{overflowWrap:"anywhere"}}>Review reference: {item.id}</small></div></li>)}</ul>:<p className={styles.notice}>No unresolved server receipts in this branch.</p>}
 {current.pendingCount>0?<p className={styles.notice}>Give the review reference to authorized support for ledger investigation. No automatic replay is available.</p>:null}</>}
 </div>:null}</details></div></section>;
}
