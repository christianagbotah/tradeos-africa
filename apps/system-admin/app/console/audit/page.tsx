"use client";

import { useEffect,useRef,useMemo, useState, type ReactNode } from "react";
import { Badge, CommandBar, CommandButton, CommandSpacer, PageHeader } from "../../components/admin-ui";
import { AdminTable, CellMain, CellMuted } from "../../components/admin-table";
import { AdminEmptyState } from "../../components/admin-empty-state";
import { IconAudit, IconRefresh } from "../../components/icons";
import { useAdminResource,usePlatformAdminSession } from "../../components/platform-admin-session";

interface AuditRow {
  id: string;
  platformUserId: string | null;
  platformUserDisplayName: string | null;
  businessId: string | null;
  businessName: string | null;
  eventType: string;
  entityType: string;
  entityId: string | null;
  reason: string | null;
  occurredAt: string;
}

export default function AuditPage() {
  const { data, loading, error, reload } = useAdminResource<{ events: AuditRow[] }>("/api/admin/audit-events?limit=200");
  const [query, setQuery] = useState("");
  const rows = useMemo(() => (data?.events ?? []).filter((event) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return `${event.platformUserDisplayName ?? "system"} ${event.businessName ?? ""} ${event.eventType} ${event.entityType} ${event.entityId ?? ""} ${event.reason ?? ""}`.toLowerCase().includes(q);
  }), [data?.events, query]);

  return (
    <div className="admin-page">
      <PageHeader eyebrow="Operations" title="Platform audit log" subtitle="Privileged control-plane events from the authoritative platform audit stream." />
      <AuditMetadataExport/>
      <p className="admin-section__sub">Showing up to 200 recent events. Search applies to this view only. Raw payloads are withheld.</p>
      <CommandBar>
        <div className="admin-commandbar__search"><input type="search" className="admin-commandbar__search-input" placeholder="Search actor, tenant, event or entity…" aria-label="Search audit events" value={query} onChange={(event) => setQuery(event.target.value)} /></div>
        <CommandSpacer />
        <CommandButton icon={IconRefresh} label="Refresh audit log" onClick={() => void reload()}>Refresh</CommandButton>
      </CommandBar>
      {loading ? <div className="admin-api-state" role="status">Loading audit events…</div> : error ? <div className="admin-api-state admin-api-state--error" role="alert">{error}</div> : (
        <AdminTable<AuditRow>
          caption="Audit events"
          columns={auditColumns}
          rows={rows}
          rowKey={(row) => row.id}
          scrollable
          maxHeight="560px"
          emptyState={<AdminEmptyState title="No audit events match" description="The platform audit stream is empty for the current search." icon={IconAudit} />}
        />
      )}
    </div>
  );
}

const auditColumns = [
  { key: "timestamp", header: "Timestamp", width: "180px", render: (row: AuditRow): ReactNode => <span className="admin-table__mono">{new Date(row.occurredAt).toLocaleString()}</span> },
  { key: "actor", header: "Actor", width: "210px", render: (row: AuditRow): ReactNode => <CellMain title={row.platformUserDisplayName ?? "System"} sub={row.platformUserId ?? "No platform user"} /> },
  { key: "eventType", header: "Event type", width: "210px", render: (row: AuditRow): ReactNode => <Badge tone="info" dot={false}>{row.eventType}</Badge> },
  { key: "entity", header: "Entity", render: (row: AuditRow): ReactNode => <CellMain title={`${row.entityType}${row.entityId ? ` · ${row.entityId}` : ""}`} sub={row.businessName ?? row.businessId ?? "Platform-wide"} /> },
  { key: "details", header: "Details", width: "300px", render: (row: AuditRow): ReactNode => <CellMuted>{row.reason ?? "Additional details withheld"}</CellMuted> },
];

function AuditMetadataExport(){
 const {adminUser,apiFetch}=usePlatformAdminSession();
 const [from,setFrom]=useState(""),[to,setTo]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const live=useRef(true),lock=useRef(false);
 useEffect(()=>{live.current=true;return()=>{live.current=false;}},[]);
 const allowed=adminUser?.role==="SUPER_ADMIN"||adminUser?.role==="PLATFORM_ADMIN";
 if(!allowed)return null;
 async function download(){
  if(!from||!to||lock.current)return;
  lock.current=true;setBusy(true);setError("");
  try{
   const response=await apiFetch("/api/admin/audit-events/export?"+new URLSearchParams({from,to}));
   if(!response.ok){const body=await response.json().catch(()=>({}));throw Error(body.message??"Export unavailable.");}
   if(!response.headers.get("content-type")?.startsWith("text/csv"))throw Error("Unexpected export response.");
   const blob=await response.blob();if(!live.current)return;
   const url=URL.createObjectURL(blob),a=document.createElement("a");
   try{a.href=url;a.download="tradeos-audit-"+from+"-"+to+".csv";document.body.appendChild(a);a.click();}
   finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  }catch(e){if(live.current)setError(e instanceof Error?e.message:"Export unavailable.");}
  finally{lock.current=false;if(live.current)setBusy(false);}
 }
 return <section className="admin-billing-card" aria-label="Audit metadata export">
  <strong>Export audit metadata</strong><p>UTC calendar dates, inclusive; maximum 31 days and 5,000 records. Actor and business IDs only; no raw payloads, reasons or names.</p>
  <div className="admin-billing-toolbar">
   <label className="admin-field"><span className="admin-field__label">From (UTC)</span><input className="admin-field__input" type="date" value={from} disabled={busy} onChange={e=>setFrom(e.target.value)}/></label>
   <label className="admin-field"><span className="admin-field__label">To (UTC)</span><input className="admin-field__input" type="date" value={to} disabled={busy} onChange={e=>setTo(e.target.value)}/></label>
   <button className="admin-secondary-button" type="button" disabled={!from||!to||from>to||busy} onClick={()=>void download()}>{busy?"Preparing…":"Download CSV"}</button>
  </div>{error&&<p role="alert">{error}</p>}
 </section>;
}
