"use client";
import {validCustomerTradingActivity,validSupplierProcurementActivity,validAccountObligationOverview,type AccountObligationOverview,type AccountObligationKind} from "@tradeos/contracts";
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
 const activity=summary&&kind==="supplier"&&validSupplierProcurementActivity(summary.supplierActivity,summary)?summary.supplierActivity:null;
 const customerActivity=summary&&kind==="customer"&&validCustomerTradingActivity(summary.customerActivity,summary)?summary.customerActivity:null;
 return <section className="tos-section" aria-label="Obligation overview">
  <div className="tos-section__head"><h3 className="tos-section__title">Branch obligation overview</h3><button type="button" disabled={!queue.online||loading} onClick={refetch}>Refresh</button></div>
  <div className="tos-section__body--padded">
   {!queue.online?<p>Connect to review current obligations.</p>:loading?<p>Loading branch obligations…</p>:summary?<><p>Open obligations ({summary.openCount}): {money(summary.openMinor)}</p><p>Past due ({summary.pastDueCount}): {money(summary.pastDueMinor)}</p><p>Due within 7 days ({summary.dueWithin7DaysCount}): {money(summary.dueWithin7DaysMinor)}</p><p>Due later ({summary.laterCount}): {money(summary.laterMinor)}</p><small>All recorded open obligations for this branch, checked {new Date(summary.asOf).toLocaleString("en-GH",{timeZone:session.timezone})}. This is not the business-wide account balance or a payment instruction.</small></>:<p>Could not verify branch obligations. Refresh to try again.</p>}
   {activity?<div style={{borderTop:"1px solid var(--tos-border,#e2e8f0)",marginTop:12,paddingTop:12}}>
    <h3 className="tos-section__title">Supplier activity · last 30 days</h3>
    <p>Goods received ({activity.receiptCount}): {money(activity.receiptMinor)}</p>
    <p>Received on supplier credit: {money(activity.creditReceiptMinor)}</p>
    <p>Received with other settlement: {money(activity.otherReceiptMinor)}</p>
    <p>Recorded return recoveries ({activity.returnCount}): {money(activity.returnRecoveryMinor)}</p>
    <p>Payments against supplier credit ({activity.creditPaymentCount}): {money(activity.creditPaymentMinor)}</p>
    <small>{new Date(activity.from).toLocaleString("en-GH",{timeZone:session.timezone})} – {new Date(activity.to).toLocaleString("en-GH",{timeZone:session.timezone})}. Receipts, returns and credit payments are separate events, not net cash expenditure.</small>
    <h3 className="tos-section__title" style={{marginTop:12}}>Current purchase orders</h3>
    <p>Awaiting goods: {activity.openOrderCount} · Past expected date: {activity.overdueOrderCount} · No expected date: {activity.undatedOrderCount}</p>
    {activity.overdueOrderCount>0?<p>Review overdue orders before placing another order with this supplier.</p>:null}
    <small>Issued orders with unreceived quantities as of {activity.localDate}. Not a supplier reliability rating.</small>
   </div>:summary&&kind==="supplier"?<p>Supplier activity could not be verified. Refresh to try again.</p>:null}
   {customerActivity?<div style={{borderTop:"1px solid var(--tos-border,#e2e8f0)",marginTop:12,paddingTop:12}}>
    <h3 className="tos-section__title">Customer activity · last 30 days</h3>
    <p>Recorded sales ({customerActivity.salesCount}): {money(customerActivity.grossRevenueMinor)}</p>
    <p>Revenue reversed ({customerActivity.returnCount} returns): {money(customerActivity.revenueReversalMinor)}</p>
    <p>Net recorded sales: {money(customerActivity.netRevenueMinor)}</p>
    <p>Received against customer credit ({customerActivity.creditPaymentCount}): {money(customerActivity.creditPaymentMinor)}</p>
    <small>{new Date(customerActivity.from).toLocaleString("en-GH",{timeZone:session.timezone})} – {new Date(customerActivity.to).toLocaleString("en-GH",{timeZone:session.timezone})}. Sales exclude tax; returns use their posting period and may relate to earlier sales. Credit collections are separate, not additional revenue or a credit score.</small>
   </div>:summary&&kind==="customer"?<p>Customer activity could not be verified. Refresh to try again.</p>:null}
  </div>
 </section>;
}
