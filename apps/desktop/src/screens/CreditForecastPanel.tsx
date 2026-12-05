import {useEffect,useState} from "react";
import type {CreditAgingReport,CreditAgingSide,CashForecastResponse} from "@tradeos/contracts";
import type {DesktopRuntime,DesktopReadyState} from "../lib/desktop-runtime.js";
import {verifiedCreditAging,verifiedCashForecast} from "../lib/financial-view.js";
import {ReportCsvButton} from "./ReportCsvButton.js";
import {fmtMoneyMinor} from "../lib/format.js";
const agingRows=[["Not due","notDueMinor"],["1–30 days overdue","overdue1To30DaysMinor"],["31–60 days overdue","overdue31To60DaysMinor"],["61–90 days overdue","overdue61To90DaysMinor"],["Over 90 days overdue","overdueOver90DaysMinor"],["Due within 7 days","dueWithin7DaysMinor"],["Due within 30 days (includes 7 days)","dueWithin30DaysMinor"]] as const;
function Aging({title,side,currency}:{title:string;side:CreditAgingSide;currency:string}){
 return <div className="dsk-card"><div className="dsk-card__head"><h3>{title}</h3></div><div className="dsk-cart__totals"><strong>{fmtMoneyMinor(side.totalOpenMinor,currency)}</strong><p>{side.obligationCount} open obligations</p>{agingRows.map(([label,k])=><div className="dsk-cart__total-row" key={k}><span>{label}</span><strong>{fmtMoneyMinor(side[k],currency)}</strong></div>)}</div></div>;
}
export function CreditForecastPanel({runtime,ready,scope,kind}:{runtime:DesktopRuntime;ready:DesktopReadyState;scope:string|null;kind:"credit"|"forecast"}){
 const [days,setDays]=useState<7|14|30>(14),[result,setResult]=useState<{days:number;data:CreditAgingReport|CashForecastResponse}|null>(null),[error,setError]=useState(false);
 const currency=ready.business.currencyCode,b=ready.business.id;
 useEffect(()=>{
  let active=true;setResult(null);setError(false);
  const request=kind==="credit"?runtime.api.getCreditAging(ready.user.id,b,scope,ready.membership.role):runtime.api.getCashForecast(ready.user.id,b,scope,ready.membership.role,days);
  void request.then(raw=>{
   const current=runtime.getCurrentReadyState();
   if(!current||current.user.id!==ready.user.id||current.business.id!==b||current.branch.id!==ready.branch.id||current.membership.role!==ready.membership.role||current.membership.staffId!==ready.membership.staffId)throw Error("Workspace changed");
   if(!(kind==="credit"?verifiedCreditAging(raw,b,scope,currency):verifiedCashForecast(raw,b,scope,currency,days)))throw Error("Invalid report evidence");
   if(active)setResult({days,data:raw});
  }).catch(()=>{if(active)setError(true);});
  return()=>{active=false;};
 },[runtime,ready,b,scope,currency,kind,days]);
 const data=result?.days===days?result.data:null;
 return <>
  {data&&!error&&<ReportCsvButton report={data} runtime={runtime} ready={ready} scope={scope}/>}
  {kind==="forecast"&&<div className="dsk-cmdbar"><label>Forecast horizon <select aria-label="Forecast horizon" value={days} onChange={e=>{const n=Number(e.target.value);if(n===7||n===14||n===30)setDays(n);}}><option value={7}>7 days</option><option value={14}>14 days</option><option value={30}>30 days</option></select></label></div>}
  {error?<p role="alert">Could not verify the report. Refresh to try again.</p>:!data?<p role="status">Loading verified report…</p>:"receivables" in data?<><p>Current credit snapshot · {data.generatedAt}</p><Aging title="Customer receivables" side={data.receivables} currency={currency}/><Aging title="Supplier payables" side={data.payables} currency={currency}/></>:<>
   <p className="dsk-text-muted">Forecast estimate, not guaranteed collections. Confidence: {data.confidence.level} · {data.confidence.historyDaysAvailable} historical days.</p>
   <div className="dsk-card"><div className="dsk-card__head"><h3>Projected cash position</h3></div><div className="dsk-cart__totals">{([["Opening cash",data.summary.openingCashMinor],["Projected closing cash",data.summary.projectedClosingCashMinor],["Lowest projected cash",data.summary.lowestProjectedCashMinor],["Contractual inflows",data.summary.totalContractualInflowsMinor],["Contractual outflows",data.summary.totalContractualOutflowsMinor]] as const).map(([label,n])=><div className="dsk-cart__total-row" key={label}><span>{label}</span><strong>{fmtMoneyMinor(n,currency)}</strong></div>)}<p>First negative cash date: {data.summary.firstNegativeCashDate??"None in horizon"}</p></div></div>
   <div className="dsk-card"><div className="dsk-card__head"><h3>Daily forecast</h3></div><div className="dsk-table__wrap"><table className="dsk-table"><thead><tr><th>Date</th><th>Opening</th><th>Net movement</th><th>Closing</th></tr></thead><tbody>{data.days.map(d=><tr key={d.date}><td>{d.date}</td><td>{fmtMoneyMinor(d.openingCashMinor,currency)}</td><td>{fmtMoneyMinor(d.netMovementMinor,currency)}</td><td>{fmtMoneyMinor(d.closingCashMinor,currency)}</td></tr>)}</tbody></table></div></div>
   <div className="dsk-card"><div className="dsk-card__head"><h3>Assumptions</h3></div><ul>{data.confidence.assumptions.map((a,i)=><li key={i}>{a}</li>)}</ul></div>
  </>}
 </>;
}
