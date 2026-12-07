"use client";
import {useEffect,useRef,useState,type FormEvent} from "react";
import Link from "next/link";
import {parseMoneyInput,formatMoneyInput} from "@tradeos/contracts";
import {useWorkspace} from "../workspace/use-workspace";
import type {Customer} from "../workspace/workspace-provider";
import {useApiFetch} from "../../../lib/use-api-fetch";
import {getOfflineQueue} from "../../../lib/offline-sync";
import {Button} from "../ui/button";
import {StatePanel} from "../ui/state-panel";
import {salonActorMatches,type SalonActor} from "../../../lib/salon-workspace-model";
import {advanceRecoveryKey,decodeAdvanceRequest,saveAdvanceRequest,clearAdvanceRequest,confirmAdvanceReceipt,verifiedAdvanceSummary,type ReceiptRequest,type AdvanceSummary,type Receipt} from "../../../lib/customer-advance-model";
import styles from "../operations/salon-workspace.module.css";
type CashAccount={id:string;businessId:string;branchId:string|null;name:string;method:string;currencyCode:string;active:boolean};
export function CustomerAdvanceWorkspace(){
 const {session,account,role,businessContext,queue,contextBusy,customers}=useWorkspace();
 if(!session||!account||contextBusy||businessContext?.business.id!==session.businessId)return <StatePanel variant="loading" title="Loading customer advances"/>;
 if(!["OWNER","ADMIN"].includes(role))return <StatePanel variant="error" title="Advance receipt access required" text="Only owners and administrators can record cash advances." />;
 const branch=businessContext.branches.find(b=>b.id===session.branchId&&b.active);
 if(!branch)return <StatePanel variant="error" title="Active branch required"/>;
 const actor={businessId:session.businessId,branchId:session.branchId,staffId:session.staffId,clientId:session.clientId,role};
 return <AdvancePanel key={advanceRecoveryKey(account.id,actor)} actor={actor} accountId={account.id} online={queue.online} currency={session.currencyCode} businessName={businessContext.business.name} branchName={branch.name} zone={branch.timezone} customers={customers}/>;
}
function AdvancePanel({actor,accountId,online,currency,businessName,branchName,zone,customers}:{actor:SalonActor;accountId:string;online:boolean;currency:string;businessName:string;branchName:string;zone:string;customers:readonly Customer[]}){
 const [customerId,setCustomerId]=useState(""),[moneyAccountId,setMoneyAccountId]=useState(""),[amount,setAmount]=useState(""),[note,setNote]=useState(""),[attested,setAttested]=useState(false);
 const [pending,setPending]=useState<ReceiptRequest|null>(null),[ready,setReady]=useState(false),[recoveryError,setRecoveryError]=useState<string|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[notice,setNotice]=useState<string|null>(null);
 const locked=useRef(false),mounted=useRef(true),key=advanceRecoveryKey(accountId,actor),endpoint="/v1/customers/advances";
 const scope="?businessId="+encodeURIComponent(actor.businessId)+"&branchId="+encodeURIComponent(actor.branchId);
 const ledger=useApiFetch<unknown>(online&&customerId?endpoint+scope+"&customerId="+encodeURIComponent(customerId):null);
 const treasury=useApiFetch<{accounts:CashAccount[]}>(online?"/v1/money-accounts"+scope:null);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(()=>{try{const r=decodeAdvanceRequest(window.sessionStorage.getItem(key),key);setPending(r);if(r)setCustomerId(r.customerId);setReady(true);setRecoveryError(null);}catch(e){setRecoveryError(e instanceof Error?e.message:"Receipt recovery unavailable.");}},[key]);
 let summary:AdvanceSummary|null=null,verificationError:string|null=null;
 try{if(online&&customerId&&!ledger.loading&&!ledger.error&&ledger.data)summary=verifiedAdvanceSummary(ledger.data,{businessId:actor.businessId,branchId:actor.branchId,customerId,currencyCode:currency});}catch(e){verificationError=e instanceof Error?e.message:"Invalid advance balance.";}
 const accounts=(Array.isArray(treasury.data?.accounts)?treasury.data.accounts:[]).filter(a=>a.businessId===actor.businessId&&(a.branchId===null||a.branchId===actor.branchId)&&a.active&&a.method==="CASH"&&a.currencyCode===currency);
 const customer=customers.find(c=>c.id===customerId);
 const disabled=!online||!ready||Boolean(recoveryError)||busy||Boolean(pending);
 const canCreate=!disabled&&Boolean(summary&&customer?.active)&&!treasury.loading&&!treasury.error&&accounts.some(a=>a.id===moneyAccountId);
 const money=(minor:number)=>currency+" "+(formatMoneyInput(minor,currency)??"Unavailable");
 const date=(s:string)=>new Intl.DateTimeFormat("en-GH",{timeZone:zone,dateStyle:"medium",timeStyle:"short"}).format(new Date(s));
 const refresh=()=>{ledger.refetch();treasury.refetch();};
 async function send(r:ReceiptRequest){
  if(!online||locked.current||!ready||recoveryError)return;
  locked.current=true;setBusy(true);setError(null);setNotice(null);
  try{
   const client=getOfflineQueue(),current=()=>mounted.current&&salonActorMatches(actor,client.sessions.load());
   if(!current())throw new Error("Workspace changed. Return to the original account.");
   saveAdvanceRequest(window.sessionStorage,key,r);setPending(r);
   const response=await client.authenticatedFetch(endpoint+scope,{method:"POST",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify(r)});
   if(!current())return;
   if(!response.ok){
    const body=await response.json().catch(()=>null) as {error?:string;message?:string}|null;
    if(!current())return;
    if([400,404,409].includes(response.status)&&["INVALID_SCOPE","INVALID_ADVANCE","CUSTOMER_UNAVAILABLE","COMMAND_CONFLICT","REVISION_CONFLICT","ADVANCE_CONFLICT","BRANCH_NOT_FOUND","CASHBOOK_INVALID"].includes(body?.error??"")){
     clearAdvanceRequest(window.sessionStorage,key,r);setPending(null);setError(body?.message??"Receipt rejected.");refresh();return;
    }
    throw new Error("Receipt confirmation unavailable. Retry the original request.");
   }
   const payload:unknown=await response.json();if(!current())return;
   const confirmed=confirmAdvanceReceipt(payload,r,actor,currency);
   clearAdvanceRequest(window.sessionStorage,key,r);setPending(null);setNotice(confirmed.replayed?"Previous receipt confirmed.":"Cash advance recorded.");
   setAmount("");setNote("");setAttested(false);refresh();
  }catch(e){if(mounted.current)setError(e instanceof Error?e.message:"Receipt confirmation unavailable.");}
  finally{locked.current=false;if(mounted.current)setBusy(false);}
 }
 function submit(e:FormEvent){
  e.preventDefault();if(!canCreate||!summary||!attested)return;
  const minor=parseMoneyInput(amount,currency);
  if(minor===null||minor<=0||!note.trim()||note.trim().length>500){setError("Enter a positive cash amount and receipt note.");return;}
  void send({customerId,moneyAccountId,commandId:crypto.randomUUID(),expectedRevision:summary.revision,amountMinor:minor,note:note.trim(),cashReceived:true});
 }
 function printReceipt(r:Receipt){
  // A dedicated, plain-text receipt document. No untrusted markup or opener access.
  if(!summary||!summary.receipts.some(x=>x.sourceId===r.sourceId)||!customer||disabled)return;
  const w=window.open("","_blank","width=540,height=760");
  if(!w){setError("Allow pop-ups to print this receipt.");return;}
  w.opener=null;
  const doc=w.document;doc.title="Customer advance receipt";
  const body=doc.body;body.replaceChildren();body.style.cssText="font:15px system-ui,sans-serif;color:#111;padding:24px;max-width:480px;margin:auto";
  const add=(tag:string,text:string)=>{const el=doc.createElement(tag);el.textContent=text;body.appendChild(el);};
  add("h1",businessName);add("p",branchName);add("h2","Customer advance receipt");add("p","Receipt: "+r.sourceId);add("p","Customer: "+customer.name);add("p",date(r.occurredAt));add("p","Cash received: "+money(r.amountMinor));add("p","Advance balance after receipt: "+money(r.balanceAfterMinor));add("p","Note: "+r.reason);add("p","Customer liability — not a sales invoice or proof of goods delivered.");
  w.focus();w.print();
 }
 return <section className={styles.shell}>
  <header className={styles.header}><div><p className={styles.eyebrow}>CUSTOMERS · {branchName}</p><h1>Customer advances</h1><p className={styles.muted}>Record cash received for future purchases. Deposits are liabilities, not revenue.</p></div><div className={styles.actions}><Link href="/customers">Customers</Link><Button variant="outline" disabled={!online||busy} onClick={refresh}>Refresh</Button></div></header>
  <div className={styles.toolbar}><label>Customer<select aria-label="Customer" disabled={busy||Boolean(pending)} value={customerId} onChange={e=>{setCustomerId(e.target.value);setAttested(false);setNotice(null);setError(null);}}><option value="">Select customer</option>{customers.map(c=><option key={c.id} value={c.id}>{c.name}{c.active?"":" (inactive)"}</option>)}</select></label></div>
  {!online?<p className={styles.warning} role="status">Offline — reconnect to review or record advances.</p>:null}
  {error||recoveryError||verificationError?<p className={styles.warning} role="alert">{error??recoveryError??verificationError}</p>:null}
  {notice?<p className={styles.success} role="status">{notice}</p>:null}
  {pending?<div className={styles.panel}><strong>Unconfirmed cash receipt</strong><p>Retry the original receipt. Do not collect the cash again or create a replacement. This tab retains the request across reloads.</p><Button variant="primary" disabled={!online||busy} onClick={()=>void send(pending)}>Retry same receipt</Button></div>:null}
  {online&&customerId&&ledger.loading?<StatePanel variant="loading" title="Loading advance balance"/>:null}
  {online&&ledger.error?<StatePanel variant="error" title="Advance balance unavailable" text={ledger.error} actionLabel="Retry" onAction={refresh}/>:null}
  {summary?<div className={styles.panel}><h2>Unallocated advance liability</h2><strong>{money(summary.balanceMinor)}</strong><p className={styles.muted}>Separate from customer credit and unpaid sales.</p><p>Received: {money(summary.receivedMinor)} · Allocated: {money(summary.allocatedMinor)}</p></div>:null}
  <form className={styles.panel} onSubmit={submit}><h2>Record cash advance</h2><fieldset disabled={disabled||!summary||!customer?.active}>
   <div className={styles.fields}><label>Cash account<select aria-label="Cash account" required value={moneyAccountId} onChange={e=>setMoneyAccountId(e.target.value)}><option value="">Select cash account</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label><label>Amount ({currency})<input aria-label="Advance amount" required inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)}/></label><label>Receipt note<input aria-label="Receipt note" required maxLength={500} value={note} onChange={e=>setNote(e.target.value)}/></label></div>
   {treasury.error?<p role="status" className={styles.warning}>Cash accounts unavailable.</p>:null}
   <label style={{display:"flex",alignItems:"center",gap:8}}><input style={{width:20,minHeight:20}} type="checkbox" checked={attested} onChange={e=>setAttested(e.target.checked)}/>I confirm physical cash has been received.</label>
   <Button variant="primary" type="submit" disabled={!canCreate||!attested}>Record cash advance</Button>
  </fieldset></form>
  {summary?<div className={styles.panel}><h2>Advance history</h2>{summary.hasOlderReceipts?<p>Latest movements and up to 100 receipts shown; balance includes older activity.</p>:null}{summary.receipts.length===0?<p className={styles.muted}>No advance receipts yet.</p>:null}
   <div className={styles.grid}>{summary.movements.filter(r=>r.kind==="ALLOCATE_TO_POSTED_SALE").map(r=><article className={styles.card} key={r.sourceId}><strong>{money(r.amountMinor)} applied to sale</strong><p className={styles.muted}>{date(r.occurredAt)} · Non-cash allocation</p><p className={styles.muted}>Balance after allocation: {money(r.balanceAfterMinor)}</p><p>{r.reason}</p></article>)}{summary.receipts.map(r=><article className={styles.card} key={r.sourceId}><strong>{money(r.amountMinor)}</strong><p className={styles.muted}>{date(r.occurredAt)} · Cash receipt</p><p className={styles.muted}>Balance after receipt: {money(r.balanceAfterMinor)}</p><p>{r.reason}</p><Button variant="outline" disabled={disabled} onClick={()=>printReceipt(r)}>Print receipt</Button></article>)}</div>
  </div>:null}
 </section>;
}
