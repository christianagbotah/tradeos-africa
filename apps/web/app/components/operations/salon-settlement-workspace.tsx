"use client";
import {useEffect,useRef,useState,type FormEvent} from "react";
import Link from "next/link";
import {formatMoneyInput,type StaffDirectoryItem} from "@tradeos/contracts";
import {useWorkspace} from "../workspace/use-workspace";
import {useApiFetch} from "../../../lib/use-api-fetch";
import {getOfflineQueue} from "../../../lib/offline-sync";
import {Button} from "../ui/button";
import {StatePanel} from "../ui/state-panel";
import {salonActorMatches,salonLocalDate,salonDayRange,type SalonActor} from "../../../lib/salon-workspace-model";
import {verifyCommissionList,settlementKey,decodeSettlement,saveSettlement,clearSettlement,confirmSettlement,type Command} from "../../../lib/salon-settlement-model";
import styles from "./salon-workspace.module.css";
type CashAccount={id:string;businessId:string;branchId:string|null;name:string;method:string;currencyCode:string;active:boolean};
export function SalonSettlementWorkspace(){
 const {session,account,role,businessContext,queue,contextBusy}=useWorkspace();
 if(!session||!account||contextBusy||businessContext?.business.id!==session.businessId)return <StatePanel variant="loading" title="Loading staff settlements"/>;
 if(!["OWNER","ADMIN"].includes(role)||businessContext.business.businessType!=="SALON_BARBER")return <StatePanel variant="error" title="Staff settlement access required"/>;
 const branch=businessContext.branches.find(b=>b.id===session.branchId&&b.active);if(!branch)return <StatePanel variant="error" title="Active branch required"/>;
 const actor={businessId:session.businessId,branchId:session.branchId,staffId:session.staffId,clientId:session.clientId,role};
 return <Panel key={settlementKey(account.id,actor)} actor={actor} accountId={account.id} currency={session.currencyCode} zone={branch.timezone} branch={branch.name} online={queue.online}/>;
}
function Panel({actor,accountId,currency,zone,branch,online}:{actor:SalonActor;accountId:string;currency:string;zone:string;branch:string;online:boolean}){
 const [date,setDate]=useState(()=>salonLocalDate(zone)),[lineId,setLineId]=useState(""),[note,setNote]=useState(""),[moneyAccountId,setMoneyAccountId]=useState(""),[confirmed,setConfirmed]=useState(false);
 const [pending,setPending]=useState<Command|null>(null),[ready,setReady]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[recoveryError,setRecoveryError]=useState<string|null>(null),[notice,setNotice]=useState<string|null>(null);
 const key=settlementKey(accountId,actor),endpoint="/v1/salon/commission-settlements",scope="?businessId="+encodeURIComponent(actor.businessId)+"&branchId="+encodeURIComponent(actor.branchId),locked=useRef(false),mounted=useRef(true);
 let range:ReturnType<typeof salonDayRange>|null=null;try{range=salonDayRange(date,zone);}catch{/* invalid date */}
 const source=useApiFetch<unknown>(online&&range?endpoint+scope+"&"+new URLSearchParams(range):null);
 const treasury=useApiFetch<{accounts:CashAccount[]}>(online?"/v1/money-accounts"+scope:null);
 const directory=useApiFetch<{staff:StaffDirectoryItem[]}>(online?"/v1/staff?businessId="+encodeURIComponent(actor.businessId):null);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(()=>{try{setPending(decodeSettlement(window.sessionStorage.getItem(key),key));setReady(true);}catch(e){setRecoveryError(e instanceof Error?e.message:"Settlement recovery unavailable.");}},[key]);
 let data:ReturnType<typeof verifyCommissionList>|null=null,verifyError:string|null=null;
 try{if(online&&range&&!source.loading&&!source.error&&source.data)data=verifyCommissionList(source.data,{businessId:actor.businessId,branchId:actor.branchId,...range},currency);}catch(e){verifyError=e instanceof Error?e.message:"Commission evidence unavailable.";}
 const selected=data?.items.find(x=>x.saleLineId===lineId),st=selected?.settlement,disabled=!online||!ready||!data||Boolean(recoveryError)||busy||Boolean(pending);
 const accounts=(Array.isArray(treasury.data?.accounts)?treasury.data.accounts:[]).filter(a=>a.businessId===actor.businessId&&(a.branchId===null||a.branchId===actor.branchId)&&a.active&&a.method==="CASH"&&a.currencyCode===currency);
 const names=new Map((Array.isArray(directory.data?.staff)?directory.data.staff:[]).filter(s=>s.businessId===actor.businessId).map(s=>[s.id,s.displayName]));
 const name=(id:string)=>names.get(id)??id.slice(0,8),money=(n:number)=>currency+" "+(formatMoneyInput(n,currency)??"Unavailable");
 const canApprove=!disabled&&selected&&selected.collected&&selected.currentMinor>0&&!st&&selected.staffId!==actor.staffId;
 const canPay=!disabled&&selected?.payable&&st?.state==="APPROVED"&&st.approvedBy!==actor.staffId&&st.retainedNetMinor===selected.retainedNetMinor&&accounts.some(a=>a.id===moneyAccountId)&&!treasury.loading&&!treasury.error&&confirmed;
 const refresh=()=>{source.refetch();treasury.refetch();directory.refetch();};
 async function send(c:Command){
  if(!online||!ready||recoveryError||locked.current)return;locked.current=true;setBusy(true);setError(null);setNotice(null);
  try{const client=getOfflineQueue(),current=()=>mounted.current&&salonActorMatches(actor,client.sessions.load());if(!current())throw Error("Workspace changed.");
   saveSettlement(window.sessionStorage,key,c);setPending(c);
   const body=c.kind==="APPROVE"?{settlementId:c.settlementId,saleLineId:c.saleLineId,attributionRevision:c.attributionRevision,expectedAmountMinor:c.expectedAmountMinor,expectedRetainedMinor:c.expectedRetainedMinor,note:c.note}:{commandId:c.commandId,action:c.kind,moneyAccountId:c.moneyAccountId,note:c.note,...(c.kind==="PAY"?{physicalConfirmed:true}:{})};
   const r=await client.authenticatedFetch(endpoint+(c.kind==="APPROVE"?"":"/"+encodeURIComponent(c.settlementId)+"/decision")+scope,{method:"POST",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});if(!current())return;
   if(!r.ok){const b=await r.json().catch(()=>null) as {error?:string;message?:string}|null;if(!current())return;
    if([400,404,409].includes(r.status)&&["INVALID_SCOPE","INVALID_COMMISSION","BRANCH_NOT_FOUND","SETTLEMENT_CONFLICT","SETTLEMENT_NOT_FOUND","COMMAND_CONFLICT","SOURCE_UNAVAILABLE","INDEPENDENT_APPROVAL_REQUIRED","CASH_ACCOUNT_UNAVAILABLE","INSUFFICIENT_CASH","CATEGORY_UNAVAILABLE","CASHBOOK_INVALID"].includes(b?.error??"")){clearSettlement(window.sessionStorage,key,c);setPending(null);setError(b?.message??"Commission action rejected.");setConfirmed(false);refresh();return;}
    throw Error("Commission confirmation unavailable. Retry original request.");
   }
   const payload:unknown=await r.json();if(!current())return;const result=confirmSettlement(payload,c,actor,currency);clearSettlement(window.sessionStorage,key,c);setPending(null);setLineId(result.settlement.saleLineId);setNotice(result.replayed?"Previous commission action confirmed.":c.kind==="APPROVE"?"Commission approved; not yet paid.":c.kind==="PAY"?"Commission cash payout recorded.":"Commission approval cancelled.");setNote("");setConfirmed(false);refresh();
  }catch(e){if(mounted.current)setError(e instanceof Error?e.message:"Commission confirmation unavailable.");}finally{locked.current=false;if(mounted.current)setBusy(false);}
 }
 function approve(e:FormEvent){e.preventDefault();if(!canApprove||!selected||!note.trim())return;void send({kind:"APPROVE",settlementId:crypto.randomUUID(),saleLineId:selected.saleLineId,attributionRevision:selected.attributionRevision,expectedAmountMinor:selected.currentMinor,expectedRetainedMinor:selected.retainedNetMinor,note:note.trim()});}
 function pay(e:FormEvent){e.preventDefault();if(!canPay||!st||!note.trim())return;void send({kind:"PAY",settlementId:st.settlementId,commandId:crypto.randomUUID(),moneyAccountId,note:note.trim(),physicalConfirmed:true});}
 function cancel(){if(disabled||st?.state!=="APPROVED"||!note.trim())return;void send({kind:"CANCEL",settlementId:st.settlementId,commandId:crypto.randomUUID(),moneyAccountId:null,note:note.trim()});}
 return <section className={styles.shell}>
  <header className={styles.header}><div><p className={styles.eyebrow}>SALON & BARBER · {branch}</p><h1>Staff commission settlements</h1><p className={styles.muted}>Approve collected service earnings and separately record actual cash payout. Approval is not a payment or posted expense.</p></div><div className={styles.actions}><Link href="/salon/earnings">Earnings review</Link><Link href="/salon/earnings/tips">Staff tips</Link><Button variant="outline" disabled={!online||busy} onClick={refresh}>Refresh</Button></div></header>
  <div className={styles.toolbar}><label>Service sale date<input aria-label="Settlement sale date" type="date" value={date} disabled={busy||Boolean(pending)} onChange={e=>{setDate(e.target.value);setLineId("");setNote("");setConfirmed(false);}}/></label><p className={styles.muted}>Branch time: {zone}</p></div>
  {!online?<p className={styles.warning}>Offline — reconnect before reviewing or settling.</p>:null}{error||recoveryError||verifyError?<p role="alert" className={styles.warning}>{error??recoveryError??verifyError}</p>:null}{notice?<p role="status" className={styles.success}>{notice}</p>:null}
  {pending?<div className={styles.panel}><strong>Unconfirmed commission action</strong><p>Retry the original request. Do not hand over cash again.</p><Button variant="primary" disabled={!online||busy} onClick={()=>void send(pending)}>Retry same commission action</Button></div>:null}
  {source.loading&&online?<StatePanel variant="loading" title="Loading collected service evidence"/>:null}{source.error?<StatePanel variant="error" title="Commission settlements unavailable" text={source.error} actionLabel="Retry" onAction={refresh}/>:null}
  {data?<div className={styles.panel}><h2>Attributed service commissions</h2>{data.items.length===0?<p>No attributed services on this date.</p>:null}<div className={styles.grid}>{data.items.map(x=><article className={styles.card} key={x.saleLineId}><strong>{x.serviceLabel} · {name(x.staffId)}</strong><p>Estimate: {money(x.currentMinor)} · Paid: {money(x.paidMinor)}</p><p>{x.collected?"Sale settled":"Sale not fully settled"} · {x.settlement?.state==="PAY"?"Paid":x.settlement?.state==="APPROVED"?"Approved":"Not approved"}</p>{x.overpaidMinor>0?<p className={styles.warning}>Later return: {money(x.overpaidMinor)} overpayment requires review. No automatic salary deduction.</p>:null}{x.approvalStale?<p className={styles.warning}>Approval is stale. Cancel and review.</p>:null}<Button variant="outline" disabled={disabled} onClick={()=>{setLineId(x.saleLineId);setNote("");setConfirmed(false);}}>Review commission</Button></article>)}</div></div>:null}
  {selected?<div className={styles.panel}><h2>{selected.serviceLabel} · {name(selected.staffId)}</h2><p>Retained service net: {money(selected.retainedNetMinor)} · Rate: {selected.rateBps/100}%</p><p>Current estimate: {money(selected.currentMinor)}</p>
   {!st?<form onSubmit={approve}><fieldset disabled={disabled}><label>Approval reason<input aria-label="Commission approval reason" maxLength={500} required value={note} onChange={e=>setNote(e.target.value)}/></label><p className={styles.muted}>Only a different authorized actor may approve a worker's own commission. The sale must be settled.</p><Button variant="primary" type="submit" disabled={!canApprove||!note.trim()}>Approve commission</Button></fieldset></form>:null}
   {st?.state==="APPROVED"?<form onSubmit={pay}><fieldset disabled={disabled}><p>Approved: {money(st.amountMinor)} by {name(st.approvedBy)}</p><label>Cash account<select aria-label="Commission cash account" value={moneyAccountId} onChange={e=>{setMoneyAccountId(e.target.value);setConfirmed(false);}}><option value="">Select account</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label><label>Payment or cancellation reason<input aria-label="Commission decision reason" maxLength={500} value={note} onChange={e=>{setNote(e.target.value);setConfirmed(false);}}/></label><label style={{display:"flex",alignItems:"center",gap:8}}><input type="checkbox" style={{width:20,minHeight:20}} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>I confirm the approved cash was physically handed over to the worker.</label><p className={styles.muted}>A different authorized actor from the approver must record payout. This records a staff expense; it does not transfer money.</p><div className={styles.actions}><Button variant="primary" type="submit" disabled={!canPay||!note.trim()}>Record commission payout</Button><Button variant="outline" disabled={disabled||!note.trim()} onClick={cancel}>Cancel approval</Button></div></fieldset></form>:null}
   {st?.state==="PAY"?<p>Canonical staff expense: {st.expenseId?.slice(0,8)} · {money(st.amountMinor)}. Paid evidence is immutable.</p>:null}
  </div>:null}
  {data?<div className={styles.panel}><h2>Approval and payout history</h2>{data.hasOlderHistory?<p>Latest 100 approvals shown.</p>:null}{data.history.map(st=><article className={styles.card} key={st.settlementId}><strong>{name(st.staffId)} · {money(st.amountMinor)} · {st.state==="PAY"?"Paid":st.state==="CANCEL"?"Cancelled":"Approved"}</strong><p>{st.note}</p>{st.decisionNote?<p>{st.decisionNote}</p>:null}</article>)}</div>:null}
 </section>;
}
