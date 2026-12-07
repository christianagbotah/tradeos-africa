import {useEffect,useRef,useState} from "react";
import type {FinancialSummaryReport} from "@tradeos/contracts";
import type {DesktopReadyState,DesktopRuntime} from "../lib/desktop-runtime.js";
import type {ScreenId} from "../lib/types.js";
import {canReadDesktopReports,canReadAllBranches,financialRanges,verifiedFinancialView,type FinancialRange} from "../lib/financial-view.js";
import {ReportCsvButton} from "./ReportCsvButton.js";
import {CreditForecastPanel} from "./CreditForecastPanel.js";
import {fmtMoneyMinor} from "../lib/format.js";
import {StatCard} from "../components/StatCard.js";
import {IconTrendUp,IconWallet,IconPackage,IconArrowLeftRight,IconRefresh,IconSell} from "../components/icons.js";
function Row({name,value,currency}:{name:string;value:number;currency:string}){
 return <div className="dsk-cart__total-row"><span>{name}</span><strong className="tnum">{fmtMoneyMinor(value,currency)}</strong></div>;
}
export function FinancialView({runtime,ready,online,dashboard,onNavigate}:{runtime:DesktopRuntime;ready:DesktopReadyState;online:boolean;dashboard:boolean;onNavigate:(id:ScreenId)=>void}){
 const allowed=canReadDesktopReports(ready.membership.role),allAllowed=canReadAllBranches(ready.membership.role);
 const [tab,setTab]=useState<"financial"|"credit"|"forecast">("financial");
 const [range,setRange]=useState<FinancialRange>(dashboard?"today":"month"),[all,setAll]=useState(false),[revision,setRevision]=useState(0);
 const [result,setResult]=useState<{key:string;report:FinancialSummaryReport}|null>(null),[failure,setFailure]=useState<string|null>(null);
 const scope=all&&allAllowed?null:ready.branch.id,businessId=ready.business.id,currency=ready.business.currencyCode;
 const actorKey=JSON.stringify([ready.user.id,businessId,ready.branch.id,ready.membership.role,ready.membership.staffId]);
 const key=JSON.stringify([actorKey,scope,range,revision,online]);
 const seq=useRef(0);
 useEffect(()=>{
  const token=++seq.current;
  if(!allowed||!online||tab!=="financial")return;
  setResult(null);setFailure(null);
  void runtime.api.getFinancialReport(ready.user.id,businessId,scope,ready.membership.role,range).then(raw=>{
   const active=runtime.getCurrentReadyState();
   if(!active||JSON.stringify([active.user.id,active.business.id,active.branch.id,active.membership.role,active.membership.staffId])!==actorKey||!verifiedFinancialView(raw,businessId,scope,currency))throw Error("Report scope or financial evidence could not be verified.");
   if(seq.current===token)setResult({key,report:raw});
  }).catch(()=>{if(seq.current===token)setFailure(key);});
  return()=>{++seq.current;};
 },[runtime,key,allowed,online,tab]);
 const report=allowed&&online&&result?.key===key?result.report:null;
 const formatDate=(value:string,timezone:string)=>new Intl.DateTimeFormat("en-GB",{dateStyle:"medium",timeStyle:"short",timeZone:timezone}).format(new Date(value));
 return <div className="dsk-screen">
  <div className="dsk-screen__head"><div><div className="dsk-screen__eyebrow">Verified financial overview</div><h1 className="dsk-screen__title">{dashboard?"Dashboard":"Reports & analytics"}</h1><p className="dsk-screen__subtitle">{scope?ready.branch.name:"All branches"} · {currency==="GHS"?"₵":currency}</p></div><div className="dsk-screen__actions">{dashboard&&<button className="dsk-btn dsk-btn--gold" onClick={()=>onNavigate("pos")}><IconSell width={16} height={16}/>New sale</button>}<button className="dsk-btn dsk-btn--outline" disabled={!allowed||!online} onClick={()=>setRevision(n=>n+1)}><IconRefresh width={16} height={16}/>Refresh</button></div></div>
  {dashboard&&<div className="dsk-cmdbar"><span>Local queue: {ready.queue.pending} pending · {ready.queue.blocked} blocked · {ready.queue.failed} need review</span><div className="dsk-cmdbar__spacer"/><button className="dsk-btn dsk-btn--outline" onClick={()=>onNavigate("sales")}>Sales</button><button className="dsk-btn dsk-btn--outline" onClick={()=>onNavigate("inventory")}>Inventory</button>{allowed&&<button className="dsk-btn dsk-btn--outline" onClick={()=>onNavigate("reports")}>Reports</button>}</div>}
  {!allowed?<p>Financial reports are restricted to authorized management and accounting roles.</p>:!online?<p>Connect online to retrieve verified ledger reports. No sample or stale financial figures are substituted.</p>:<>
   {!dashboard&&<div className="dsk-cmdbar">{(["financial","credit","forecast"] as const).map(t=><button type="button" key={t} className="dsk-btn dsk-btn--outline" aria-pressed={tab===t} onClick={()=>setTab(t)}>{t==="financial"?"Financial summary":t==="credit"?"Credit aging":"Cash forecast"}</button>)}</div>}
   {!dashboard&&<div className="dsk-cmdbar">{tab==="financial"&&<label>Period <select aria-label="Report period" value={range} onChange={e=>{const value=financialRanges.find(x=>x[0]===e.target.value);if(value)setRange(value[0]);}}>{financialRanges.map(([v,label])=><option key={v} value={v}>{label}</option>)}</select></label>}{allAllowed&&<label>Scope <select aria-label="Report branch scope" value={all?"all":"branch"} onChange={e=>setAll(e.target.value==="all")}><option value="branch">Current branch</option><option value="all">All branches</option></select></label>}</div>}
   {tab!=="financial"?<CreditForecastPanel key={actorKey+":"+scope+":"+tab+":"+revision} runtime={runtime} ready={ready} scope={scope} kind={tab}/>:failure===key?<p role="alert">Could not verify the financial report. Refresh to try again.</p>:!report?<p role="status">Loading verified report…</p>:<>
    {!dashboard&&<ReportCsvButton report={report} runtime={runtime} ready={ready} scope={scope}/>}
    <p className="dsk-text-muted">Period: {formatDate(report.period.from,report.period.timezone)} – {formatDate(report.period.to,report.period.timezone)} · {report.period.timezone}</p>
    <div className="dsk-statgrid">
     <StatCard label="Net revenue" value={fmtMoneyMinor(report.flow.netRevenueMinor,currency)} icon={<IconTrendUp/>} tone="positive" hint="After recorded returns, tax separate"/>
     <StatCard label="Operating profit" value={fmtMoneyMinor(report.flow.operatingProfitMinor,currency)} icon={<IconArrowLeftRight/>} tone="gold" hint="Recorded trade activity"/>
     <StatCard label="Cash ledger balance" value={fmtMoneyMinor(report.position.cashBalanceMinor,currency)} icon={<IconWallet/>} tone="gold" hint="At period end"/>
     <StatCard label="Inventory value" value={fmtMoneyMinor(report.position.inventoryValueMinor,currency)} icon={<IconPackage/>} tone="gold" hint="Current snapshot"/>
    </div>
    <div className="dsk-card"><div className="dsk-card__head"><h3>Operating profit and loss</h3></div><div className="dsk-cart__totals">
      {([["Gross revenue",report.flow.grossRevenueMinor],["Returns reversal",-report.flow.returnsRevenueMinor],["Net revenue",report.flow.netRevenueMinor],["Net cost of goods sold",-report.flow.netCogsMinor],["Gross profit",report.flow.grossProfitMinor],["Operating expenses",-report.flow.expenseMinor],["Purchase return variance",report.flow.purchaseReturnVarianceMinor],["Operating profit",report.flow.operatingProfitMinor],["Net sales tax (separate)",report.flow.netTaxMinor]] as const).map(([name,value])=><Row key={name} name={name} value={value} currency={currency}/>)}
      <p className="dsk-text-muted">Recorded trade activity; not a statutory full income statement.</p>
    </div></div>
    <div className="dsk-card"><div className="dsk-card__head"><h3>Cash movement and financial position</h3></div><div className="dsk-cart__totals">
      {typeof report.position.customerAdvanceLiabilityMinor==="number" && Number.isSafeInteger(report.position.customerAdvanceLiabilityMinor) && report.position.customerAdvanceLiabilityMinor>=0 ? <Row name="Customer advance liability" value={report.position.customerAdvanceLiabilityMinor} currency={currency}/> : null}
      {([["Cash inflows",report.flow.cashInflowMinor],["Cash outflows",-report.flow.cashOutflowMinor],["Net cash movement",report.flow.netCashMovementMinor],["Cash ledger balance",report.position.cashBalanceMinor],["Customer receivables",report.position.receivablesMinor],["Customer credit balances",report.position.customerCreditBalanceMinor],["Supplier payables",report.position.payablesMinor],["Supplier credit balances",report.position.supplierCreditBalanceMinor]] as const).map(([name,value])=><Row key={name} name={name} value={value} currency={currency}/>)}
    </div></div>
    {!dashboard&&<><div className="dsk-card"><div className="dsk-card__head"><h3>Current inventory valuation</h3></div><div className="dsk-cart__totals"><Row name="Available" value={report.position.inventoryAvailableValueMinor} currency={currency}/><Row name="Quarantine" value={report.position.inventoryQuarantineValueMinor} currency={currency}/><Row name="Other locations" value={report.position.inventoryOtherValueMinor} currency={currency}/><p className="dsk-text-muted">Current snapshot, not historical: {formatDate(report.position.inventorySnapshotAt,report.period.timezone)}</p></div></div>
     <div className="dsk-card"><div className="dsk-card__head"><h3>Daily performance</h3></div><div className="dsk-table__wrap"><table className="dsk-table"><thead><tr><th>Date</th><th data-num>Sales</th><th data-num>Net revenue</th><th data-num>Operating profit</th><th data-num>Cash movement</th></tr></thead><tbody>{report.daily.map(d=><tr key={d.date}><td>{d.date}</td><td data-num>{d.salesCount}</td><td data-num>{fmtMoneyMinor(d.netRevenueMinor,currency)}</td><td data-num>{fmtMoneyMinor(d.operatingProfitMinor,currency)}</td><td data-num>{fmtMoneyMinor(d.cashNetMinor,currency)}</td></tr>)}</tbody></table></div></div>
     <div className="dsk-card"><div className="dsk-card__head"><h3>Top items by net revenue</h3></div><div className="dsk-table__wrap"><table className="dsk-table"><thead><tr><th>Item / unit</th><th data-num>Sold</th><th data-num>Returned</th><th data-num>Net revenue</th><th data-num>Gross profit</th></tr></thead><tbody>{report.topItems.map(i=><tr key={i.itemId+":"+i.unitCode}><td>{i.itemName} · {i.unitCode}</td><td data-num>{i.quantitySold}</td><td data-num>{i.quantityReturned}</td><td data-num>{fmtMoneyMinor(i.netRevenueMinor,currency)}</td><td data-num>{fmtMoneyMinor(i.grossProfitMinor,currency)}</td></tr>)}</tbody></table></div></div></>}
   </>}
  </>}
 </div>;
}
