"use client";

import Link from "next/link";
import { useWorkspace } from "../../components/workspace/use-workspace";
import { BusinessNotificationPanel } from "../../components/dashboard/business-notification-panel";

export default function BusinessPulsePage(){
 const {session,account,role,contextBusy}=useWorkspace();
 const allowed=!!session&&!!account&&["OWNER","ADMIN","MANAGER","ACCOUNTANT"].includes(role);
 if(contextBusy)return <main aria-busy="true"><p role="status">Checking workspace access…</p></main>;
 if(!allowed)return <main><h1>Business Pulse</h1><p role="alert">Your role does not have access to business alerts.</p><Link href="/dashboard">Return to dashboard</Link></main>;
 return <main style={{display:"grid",gap:"1rem",maxWidth:"70rem",margin:"0 auto",padding:"1rem",minWidth:0}}>
  <header><h1>Business Pulse</h1><p>Review current branch alerts and pending owner approvals.</p></header>
  <BusinessNotificationPanel initiallyOpen/>
  <Link href="/dashboard">Open dashboard follow-up tasks</Link>
 </main>;
}
