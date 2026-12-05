import {useState} from "react";
import type {DesktopReadyState,DesktopRuntime} from "../lib/desktop-runtime.js";
import {buildFinancialCsv,type ExportReport} from "../lib/report-export.js";
import {canReadDesktopReports,canReadAllBranches} from "../lib/financial-view.js";
import {IconDownload} from "../components/icons.js";
export function ReportCsvButton({report,runtime,ready,scope}:{report:ExportReport;runtime:DesktopRuntime;ready:DesktopReadyState;scope:string|null}){
 const [notice,setNotice]=useState("");
 function save(){
  try{
   const active=runtime.getCurrentReadyState();
   if(!active||active.user.id!==ready.user.id||active.business.id!==ready.business.id||active.branch.id!==ready.branch.id||active.membership.staffId!==ready.membership.staffId||active.membership.role!==ready.membership.role||!canReadDesktopReports(active.membership.role)||(scope===null?!canReadAllBranches(active.membership.role):scope!==active.branch.id))throw Error("Report workspace changed.");
   const csv=buildFinancialCsv(report,active.business.id,scope,active.business.currencyCode);
   const kind="flow" in report?"financial-summary":"receivables" in report?"credit-aging":"cash-forecast-estimate";
   const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
   const a=document.createElement("a");
   try{a.href=url;a.download="TradeOS-"+kind+"-"+new Date().toISOString().slice(0,10)+".csv";document.body.appendChild(a);a.click();setNotice("CSV handed to your download manager. Contains business financial data; store securely.");}
   finally{a.remove();window.setTimeout(()=>URL.revokeObjectURL(url),30000);}
  }catch{setNotice("Could not verify or export this report. Refresh the current workspace.");}
 }
 return <div className="dsk-cmdbar"><button type="button" className="dsk-btn dsk-btn--outline" onClick={save}><IconDownload width={16} height={16}/>Download CSV</button>{notice&&<span role="status">{notice}</span>}</div>;
}
