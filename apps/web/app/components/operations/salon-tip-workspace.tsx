"use client";
import {useEffect,useRef,useState,type FormEvent} from "react";
import Link from "next/link";
import {parseMoneyInput,formatMoneyInput,type SalonBooking,type StaffDirectoryItem} from "@tradeos/contracts";
import {useWorkspace} from "../workspace/use-workspace";
import {useApiFetch} from "../../../lib/use-api-fetch";
import {getOfflineQueue} from "../../../lib/offline-sync";
import {Button} from "../ui/button";
import {StatePanel} from "../ui/state-panel";
import {salonActorMatches,salonLocalDate,salonDayRange,type SalonActor} from "../../../lib/salon-workspace-model";
import {verifyTipList,tipKey,decodeTip,saveTip,clearTip,confirmTip,type Command} from "../../../lib/salon-tip-model";
import styles from "./salon-workspace.module.css";
type CashAccount={id:string;businessId:string;branchId:string|null;name:string;method:string;currencyCode:string;active:boolean};
export function SalonTipWorkspace(){
 const {session,account,role,businessContext,queue,contextBusy}=useWorkspace();
 if(!session||!account||contextBusy||businessContext?.business.id!==session.businessId)return <StatePanel variant="loading" title="Loading staff tips"/>;
 if(!["OWNER","ADMIN"].includes(role)||businessContext.business.businessType!=="SALON_BARBER")return <StatePanel variant="error" title="Staff tip access required"/>;
 const branch=businessContext.branches.find(b=>b.id===session.branchId&&b.active);if(!branch)return <StatePanel variant="error" title="Active branch required"/>;
 const actor={businessId:session.businessId,branchId:session.branchId,staffId:session.staffId,clientId:session.clientId,role};
 return <Panel key={tipKey(account.id,actor)} actor={actor} accountId={account.id} currency={session.currencyCode} zone={branch.timezone} branch={branch.name} online={queue.online}/>;
}
function Panel({actor,accountId,currency,zone,branch,online}:{actor:SalonActor;accountId:string;currency:string;zone:string;branch:string;online:boolean}){
 const [date,setDate]=useState(()=>salonLocalDate(zone)),[bookingId,setBookingId]=useState(""),[account,setAccount]=useState(""),[amount,setAmount]=useState(""),[reason,setReason]=useState(""),[received,setReceived]=useState(false);
 const [receiptId,setReceiptId]=useState(""),[payNote,setPayNote]=useState(""),[handed,setHanded]=useState(false);
 const [pending,setPending]=useState<Command|null>(null),[ready,setReady]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[recoveryError,setRecoveryError]=useState<string|null>(null),[notice,setNotice]=useState<string|null>(null);
 const key=tipKey(accountId,actor),endpoint="/v1/salon/tips",scope="?businessId="+encodeURIComponent(actor.businessId)+"&branchId="+encodeURIComponent(actor.branchId),locked=useRef(false),mounted=useRef(true);
 let range:ReturnType<typeof salonDayRange>|null=null;try{range=salonDayRange(date,zone);}catch{/* invalid date */}
 const source=useApiFetch<unknown>(online?endpoint+scope:null),bookings=useApiFetch<{bookings:SalonBooking[];hasMore:boolean}>(online&&range?"/v1/salon/bookings"+scope+"&"+new URLSearchParams(range):null);
 const treasury=useApiFetch<{accounts:CashAccount[]}>(online?"/v1/money-accounts"+scope:null),directory=useApiFetch<{staff:StaffDirectoryItem[]}>(online?"/v1/staff?businessId="+encodeURIComponent(actor.businessId):null);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(()=>{try{setPending(decodeTip(window.sessionStorage.getItem(key),key));setReady(true);}catch(e){setRecoveryError(e instanceof Error?e.message:"Tip recovery unavailable.");}},[key]);
 let data:ReturnType<typeof verifyTipList>|null=null,verifyError:string|null=null;
 try{if(online&&!source.loading&&!source.error&&source.data)data=verifyTipList(source.data,actor,currency);}catch(e){verifyError=e instanceof Error?e.message:"Tip evidence unavailable.";}
 const disabled=!online||!ready||!data||Boolean(recoveryError)||busy||Boolean(pending);
 const appointments=!bookings.loading&&!bookings.error&&!bookings.data?.hasMore&&Array.isArray(bookings.data?.bookings)?bookings.data.bookings.filter(b=>b.businessId===actor.businessId&&b.branchId===actor.branchId&&b.state==="COMPLETED"):[];
 const accounts=(Array.isArray(treasury.data?.accounts)?treasury.data.accounts:[]).filter(a=>a.businessId===actor.businessId&&(a.branchId===null||a.branchId===actor.branchId)&&a.active&&a.method==="CASH"&&a.currencyCode===currency);
 const names=new Map((Array.isArray(directory.data?.staff)?directory.data.staff:[]).filter(s=>s.businessId===actor.businessId).map(s=>[s.id,s.displayName]));
 const selected=data?.receipts.find(x=>x.receiptId===receiptId),n=parseMoneyInput(amount,currency),money=(x:number)=>currency+" "+(formatMoneyInput(x,currency)??"Unavailable"),name=(id:string)=>names.get(id)??id.slice(0,8);
 const canReceive=!disabled&&!treasury.loading&&!treasury.error&&appointments.some(b=>b.bookingId===bookingId)&&accounts.some(a=>a.id===account)&&n!==null&&n>0&&received&&Boolean(reason.trim());
 const canPay=!disabled&&selected?.payoutId===null&&selected.staffId!==actor.staffId&&!treasury.loading&&!treasury.error&&accounts.some(a=>a.id===selected.moneyAccountId)&&handed&&Boolean(payNote.trim());
 const refresh=()=>{source.refetch();bookings.refetch();treasury.refetch();directory.refetch();};
 async function send(c:Command){
  if(!online||!ready||recoveryError||locked.current)return;locked.current=true;setBusy(true);setError(null);setNotice(null);
  try{const client=getOfflineQueue(),current=()=>mounted.current&&salonActorMatches(actor,client.sessions.load());if(!current())throw Error("Workspace changed.");
   saveTip(window.sessionStorage,key,c);setPending(c);
   const body=c.kind==="RECEIVE"?{bookingId:c.bookingId,moneyAccountId:c.moneyAccountId,commandId:c.commandId,amountMinor:c.amountMinor,note:c.note,physicalConfirmed:true}:{commandId:c.commandId,expectedAmountMinor:c.expectedAmountMinor,note:c.note,physicalConfirmed:true};
   const r=await client.authenticatedFetch(endpoint+(c.kind==="RECEIVE"?"":"/"+encodeURIComponent(c.receiptId)+"/pay")+scope,{method:"POST",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});if(!current())return;
   if(!r.ok){const b=await r.json().catch(()=>null) as {error?:string;message?:string}|null;if(!current())return;
    if([400,404,409].includes(r.status)&&["INVALID_SCOPE","INVALID_TIP","BRANCH_NOT_FOUND","TIP_CONFLICT","BOOKING_UNAVAILABLE","RECEIPT_UNAVAILABLE","COMMAND_CONFLICT","CASH_ACCOUNT_UNAVAILABLE","INDEPENDENT_ACTOR_REQUIRED","INSUFFICIENT_CASH","REPORT_TOO_LARGE","CASHBOOK_INVALID"].includes(b?.error??"")){clearTip(window.sessionStorage,key,c);setPending(null);setError(b?.message??"Tip change rejected.");setReceived(false);setHanded(false);refresh();return;}
    throw Error("Tip confirmation unavailable. Retry original request.");
   }
   const payload:unknown=await r.json();if(!current())return;const result=confirmTip(payload,c,actor,currency);clearTip(window.sessionStorage,key,c);setPending(null);setReceiptId(result.receipt.receiptId);setNotice(result.replayed?"Previous tip action confirmed.":c.kind==="RECEIVE"?"Cash tip received for worker.":"Cash tip payout recorded.");setAmount("");setReason("");setPayNote("");setReceived(false);setHanded(false);refresh();
  }catch(e){if(mounted.current)setError(e instanceof Error?e.message:"Tip confirmation unavailable.");}finally{locked.current=false;if(mounted.current)setBusy(false);}
 }
 function receive(e:FormEvent){e.preventDefault();if(!canReceive||n===null)return;void send({kind:"RECEIVE",bookingId,moneyAccountId:account,commandId:crypto.randomUUID(),amountMinor:n,note:reason.trim(),physicalConfirmed:true});}
 function pay(e:FormEvent){e.preventDefault();if(!canPay||!selected)return;void send({kind:"PAY",receiptId:selected.receiptId,commandId:crypto.randomUUID(),expectedAmountMinor:selected.amountMinor,note:payNote.trim(),physicalConfirmed:true});}
 return <section className={styles.shell}>
  <header className={styles.header}><div><p className={styles.eyebrow}>SALON & BARBER · {branch}</p><h1>Staff tips</h1><p className={styles.muted}>Track separate cash tips held for workers. Tips are owed to staff, not shop revenue or commission expense.</p></div><div className={styles.actions}><Link href="/salon/earnings/settlements">Commission settlements</Link><Button variant="outline" disabled={!online||busy} onClick={refresh}>Refresh</Button></div></header>
  {!online?<p className={styles.warning}>Offline — reconnect before recording tips.</p>:null}{error||recoveryError||verifyError?<p role="alert" className={styles.warning}>{error??recoveryError??verifyError}</p>:null}{notice?<p role="status" className={styles.success}>{notice}</p>:null}
  {pending?<div className={styles.panel}><strong>Unconfirmed tip action</strong><p>Retry the exact request. Do not receive or hand over cash again.</p><Button variant="primary" disabled={!online||busy} onClick={()=>void send(pending)}>Retry same tip action</Button></div>:null}
  {source.loading&&online?<StatePanel variant="loading" title="Loading staff tip evidence"/>:null}{source.error?<StatePanel variant="error" title="Tips unavailable" text={source.error} actionLabel="Retry" onAction={refresh}/>:null}
  {data?<div className={styles.panel}><h2>Staff tip balances</h2><div className={styles.grid}>{data.totals.map(t=><article className={styles.card} key={t.staffId}><strong>{name(t.staffId)}</strong><p>Received: {money(t.receivedMinor)} · Paid: {money(t.paidMinor)}</p><p>Owed to worker: {money(t.liabilityMinor)}</p></article>)}</div></div>:null}
  <form className={styles.panel} onSubmit={receive}><h2>Record separate cash tip</h2><fieldset disabled={disabled}><div className={styles.fields}>
   <label>Appointment date<input type="date" aria-label="Tip appointment date" value={date} onChange={e=>{setDate(e.target.value);setBookingId("");setReceived(false);}}/></label>
   <label>Completed appointment<select aria-label="Tip appointment" required value={bookingId} onChange={e=>{setBookingId(e.target.value);setReceived(false);}}><option value="">Select appointment</option>{appointments.map(b=><option key={b.bookingId} value={b.bookingId}>{b.serviceLabel} · {name(b.staffId)} · {b.chairCode}</option>)}</select></label>
   <label>Cash account<select aria-label="Tip cash account" required value={account} onChange={e=>{setAccount(e.target.value);setReceived(false);}}><option value="">Select cash account</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
   <label>Tip amount ({currency})<input aria-label="Tip amount" inputMode="decimal" value={amount} onChange={e=>{setAmount(e.target.value);setReceived(false);}}/></label><label>Receipt note<input aria-label="Tip receipt note" maxLength={500} value={reason} onChange={e=>{setReason(e.target.value);setReceived(false);}}/></label>
  </div><label style={{display:"flex",alignItems:"center",gap:8}}><input type="checkbox" style={{width:20,minHeight:20}} checked={received} onChange={e=>setReceived(e.target.checked)}/>I confirm this separate cash tip was received for the worker, not included in a sale.</label><Button variant="primary" type="submit" disabled={!canReceive}>Record cash tip</Button></fieldset></form>
  {data?<div className={styles.panel}><h2>Open and recent tip receipts</h2>{data.hasMore?<p>Latest 100 receipts, open tips first.</p>:null}<div className={styles.grid}>{data.receipts.map(t=><article className={styles.card} key={t.receiptId}><strong>{name(t.staffId)} · {money(t.amountMinor)}</strong><p>{t.payoutId?"Paid":"Held for worker"} · {t.note}</p><Button variant="outline" disabled={disabled} onClick={()=>{setReceiptId(t.receiptId);setPayNote("");setHanded(false);}}>Review tip</Button></article>)}</div></div>:null}
  {selected?<div className={styles.panel}><h2>{name(selected.staffId)} · {money(selected.amountMinor)}</h2>{selected.payoutId?<p>Paid · {selected.payoutNote}</p>:<form onSubmit={pay}><fieldset disabled={disabled}><p>Pay the complete receipt from the original cash account. Another authorized actor must record a worker's own tip payout.</p><label>Payout note<input aria-label="Tip payout note" maxLength={500} value={payNote} onChange={e=>{setPayNote(e.target.value);setHanded(false);}}/></label><label style={{display:"flex",alignItems:"center",gap:8}}><input type="checkbox" style={{width:20,minHeight:20}} checked={handed} onChange={e=>setHanded(e.target.checked)}/>I confirm the full tip was physically handed to the worker.</label><Button variant="primary" type="submit" disabled={!canPay}>Record tip payout</Button></fieldset></form>}</div>:null}
 </section>;
}
