"use client";
import {useEffect,useState} from "react";
import {summarizeListedPurchaseReturns} from "@tradeos/contracts";
import {useWorkspace} from "../workspace/use-workspace";
import {MoneyValue} from "../business/money-value";
export function PurchaseReturnInsight({detail}:{detail:{purchase:{businessId:string;branchId:string;currencyCode:string};returns:unknown}}){
 const {session,role}=useWorkspace();
 const [online,setOnline]=useState(false);
 useEffect(()=>{const change=()=>setOnline(navigator.onLine);change();window.addEventListener("online",change);window.addEventListener("offline",change);return()=>{window.removeEventListener("online",change);window.removeEventListener("offline",change);};},[]);
 if(!session||!online||!["OWNER","ADMIN","MANAGER","ACCOUNTANT"].includes(role)||detail.purchase.businessId!==session.businessId||detail.purchase.branchId!==session.branchId||detail.purchase.currencyCode!==session.currencyCode)return null;
 const s=summarizeListedPurchaseReturns(detail.returns);
 const currency=session.currencyCode;
 return <section className="tos-section" aria-label="Purchase return insight"><div className="tos-section__head"><h3 className="tos-section__title">Purchase return insight</h3></div><div className="tos-section__body--padded">
 {s?<><p>Recorded supplier recovery: <MoneyValue minor={s.recoveryMinor} currencyCode={currency}/></p><p>Inventory value removed: <MoneyValue minor={s.inventoryRemovedMinor} currencyCode={currency}/></p><p>Recovery less inventory value: <MoneyValue minor={s.varianceMinor} currencyCode={currency}/></p><small>{s.possiblyTruncated?"Latest 25 return cases only. ":"Listed return cases only. "}Not the outstanding supplier balance or current stock value.</small></>:<p>Return totals could not be verified.</p>}
 </div></section>;
}
