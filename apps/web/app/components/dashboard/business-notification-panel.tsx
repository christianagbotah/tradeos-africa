"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import {validatePulse,summarizePulse,filterPulse,PULSE_FILTERS,type PulseFilter,type BusinessNotificationItem,type BusinessNotificationsResponse} from "@tradeos/contracts";
import { useWorkspace } from "../workspace/use-workspace";
import { useApiFetch } from "../../../lib/use-api-fetch";
import { getOfflineQueue } from "../../../lib/offline-sync";
import { readApiErrorMessage } from "../../../lib/auth-fetch";
import styles from "./business-notification-panel.module.css";

const ROLES = new Set(["OWNER","ADMIN","MANAGER","ACCOUNTANT"]);
const LEVELS = ["CRITICAL","HIGH","MEDIUM","LOW","INFO"];

export function BusinessNotificationPanel({ initiallyOpen=false }: { initiallyOpen?:boolean } = {}) {
  const { session, role, queue,account } = useWorkspace();
  const scopeKey=session&&account?JSON.stringify([account.id,session.businessId,session.branchId,session.staffId,role,queue.online]):"unavailable";
  return <ScopedNotificationPanel key={scopeKey} initiallyOpen={initiallyOpen}/>;
}
function ScopedNotificationPanel({initiallyOpen}:{initiallyOpen:boolean}) {
  const { session, role, queue,account } = useWorkspace();
  const [working, setWorking] = useState<string | null>(null);
  const [noticeError, setNoticeError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [filter,setFilter]=useState<PulseFilter>("ALL");
  const identity=useMemo(()=>({}),[account?.id,session?.businessId,session?.branchId,session?.staffId,session?.accessToken,session?.refreshToken,role,queue.online]);
  const identityRef = useRef(identity);
  identityRef.current = identity;
  const allowed = role !== null && ROLES.has(role);
  const params = session && allowed && queue.online
    ? "businessId=" + encodeURIComponent(session.businessId) +
      "&branchId=" + encodeURIComponent(session.branchId)
    : null;
  const { data, loading, error, refetch } = useApiFetch<BusinessNotificationsResponse>(
    params ? "/v1/intelligence/notifications?" + params : null,
  );
  if (!allowed || !session) return null;
  const valid = data && !loading && !error && queue.online &&
    validatePulse(data,session.businessId,session.branchId,role==="OWNER");
  const inbox = valid ? data : null;
  const filtered=inbox?filterPulse(inbox.notifications,filter):[];
  const items=filtered.slice(0,expanded?100:8);
  const pulse=inbox?summarizePulse(inbox):null;

  async function markRead(item: BusinessNotificationItem) {
    if (!queue.online || !params || working) return;
    const before = identity;
    setWorking(item.kind + ":" + item.id);
    setNoticeError(null);
    try {
      const response = await getOfflineQueue().authenticatedFetch(
        "/v1/intelligence/notifications/" + item.kind +
        "/" + encodeURIComponent(item.id) + "/read?" + params,
        { method: "POST" },
      );
      if (!response.ok) throw new Error(await readApiErrorMessage(response));
      if (identityRef.current === before) refetch();
    } catch (err) {
      if (identityRef.current === before) {
        setNoticeError(err instanceof Error ? err.message : "Could not mark notification as read.");
        refetch();
      }
    } finally {
      setWorking(null);
    }
  }
  return (
    <section className={styles.panel} aria-label="Business notifications">
      <details open={initiallyOpen||undefined}>
        <summary className={styles.summary}>
          <span className={styles.title}>Business Pulse</span>
          <span className={styles.count}>
            {queue.online && inbox
              ? inbox.unreadCount.toLocaleString("en-GH") + " unread"
              : "Online updates"}
          </span>
        </summary>
        <div className={styles.body}>
          <p className={styles.intro}>
            Your business alerts and owner approval requests. Read confirmations are private to your account.
          </p>
          {pulse?<><p className={styles.intro}>{pulse.unread} unread · {pulse.priority} priority{role==="OWNER"?" · "+pulse.approvals+" awaiting approval":""}{pulse.truncated?" (loaded alerts only)":""}</p><div className={styles.actions}>{PULSE_FILTERS.map(f=><button key={f} type="button" aria-pressed={filter===f} onClick={()=>{setFilter(f);setExpanded(false);}}>{f==="ALL"?"All":f==="UNREAD"?"Unread":"Priority"}</button>)}</div></>:null}
          <div className={styles.actions}><button type="button" onClick={refetch} disabled={loading||!queue.online||working!==null}>Refresh alerts</button>{!initiallyOpen?<Link href="/business-pulse" className={styles.open}>Open Business Pulse</Link>:null}</div>
          {!queue.online ? (
            <p className={styles.notice} role="status">
              Connect to load current notifications. Offline sales are unaffected.
            </p>
          ) : loading ? (
            <p className={styles.notice} role="status">Loading notifications…</p>
          ) : error ? (
            <p className={styles.notice} role="alert">Could not load notifications: {error}</p>
          ) : inbox === null ? (
            <p className={styles.notice}>Notifications are unavailable for this branch.</p>
          ) : inbox.notifications.length === 0 ? (
            <p className={styles.notice}>No active notifications at the moment.</p>
          ) : (
            <>
              {noticeError ? <p role="alert" className={styles.notice}>{noticeError}</p> : null}
              {items.length===0?<p className={styles.notice}>No notifications match this filter.</p>:null}
              <ul className={styles.list}>
                {items.map((item) => (
                  <li key={item.kind + ":" + item.id} className={styles.item}>
                    <div className={styles.itemBody}>
                      <div className={styles.itemHeading}>
                        <span className={styles.severity}>{LEVELS.includes(item.severity) ? item.severity : "INFO"}</span>
                        <strong>{item.title}</strong>
                        {!item.readAt ? <span className={styles.unread}>Unread</span> : null}
                      </div>
                      <p>{item.summary}</p>
                      <small>{new Date(item.occurredAt).toLocaleString("en-GH",
                        { dateStyle:"medium", timeStyle:"short" })}</small>
                    </div>
                    <div className={styles.actions}>
                      <Link href={item.href} className={styles.open}>Review</Link>
                      {!item.readAt ? (
                        <button type="button" disabled={working !== null || !queue.online}
                          onClick={() => { void markRead(item); }}>
                          {working === item.kind + ":" + item.id ? "Saving…" : "Mark read"}
                        </button>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
              {filtered.length > 8 ? (
                <button type="button" className={styles.more}
                  onClick={() => setExpanded((wasExpanded) => !wasExpanded)}
                  aria-expanded={expanded}>
                  {expanded ? "Show fewer notifications" : "Show all loaded notifications"}
                </button>
              ) : null}
              {inbox.truncated ? (
                <p className={styles.notice}>
                  Showing the first 100 priority notifications. The full history is not included.
                </p>
              ) : null}
            </>
          )}
        </div>
      </details>
    </section>
  );
}
