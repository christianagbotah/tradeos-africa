"use client";
import {validAccountObligationOverview,type AccountObligationOverview,type AccountObligationKind} from "@tradeos/contracts";
import {useWorkspace} from "../workspace/use-workspace";
import {useApiFetch} from "../../../lib/use-api-fetch";
import {MoneyValue} from "./money-value";

export function AccountObligationSummary({kind,id}:{kind:AccountObligationKind;id:string}){
 const {session,role,account,queue}=useWorkspace();
 if(!session||!["OWNER","ADMIN","MANAGER","ACCOUNTANT"].includes(role))return null;
 return <ScopedOverview key={JSON.stringify([account?.id,session.staffId,session.businessId,session.branchId,session.currencyCode,role,queue.online,kind,id])} kind={kind} id={id}/>;
}
function ScopedOverview({kind,id}:{kind:AccountObligationKind;id:string}){
 const {session,queue}=useWorkspace();
 const path=queue.online&&session?"/v1/intelligence/accounts/"+kind+"/"+encodeURIComponent(id)+"?"+new URLSearchParams({businessId:session.businessId,branchId:session.branchId}):null;
 const {data,loading,error,refetch}=useApiFetch<AccountObligationOverview>(path);
 if(!session)return null;
 const summary=queue.online&&!loading&&!error&&validAccountObligationOverview(data,session.businessId,session.branchId,kind,id,session.currencyCode)?data:null;
 const money=(minor:number)=><MoneyValue minor={minor} currencyCode={session.currencyCode}/>;
 return <section className="tos-section" aria-label="Obligation overview">
  <div className="tos-section__head"><h3 className="tos-section__title">Branch obligation overview</h3><button type="button" disabled={!queue.online||loading} onClick={refetch}>Refresh</button></div>
  <div className="tos-section__body--padded">
   {!queue.online?<p>Connect to review current obligations.</p>:loading?<p>Loading branch obligations…</p>:summary?<><p>Open obligations ({summary.openCount}): {money(summary.openMinor)}</p><p>Past due ({summary.pastDueCount}): {money(summary.pastDueMinor)}</p><p>Due within 7 days ({summary.dueWithin7DaysCount}): {money(summary.dueWithin7DaysMinor)}</p><p>Due later ({summary.laterCount}): {money(summary.laterMinor)}</p><small>All recorded open obligations for this branch, checked {new Date(summary.asOf).toLocaleString("en-GH",{timeZone:session.timezone})}. This is not the business-wide account balance or a payment instruction.</small></>:<p>Could not verify branch obligations. Refresh to try again.</p>}
  </div>
 </section>;
}
