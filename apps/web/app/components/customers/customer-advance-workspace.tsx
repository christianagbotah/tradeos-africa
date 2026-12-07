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
import {advanceRecoveryKey,decodeAdvanceRequest,saveAdvanceRequest,clearAdvanceRequest,confirmAdvanceReceipt,confirmAdvanceAllocation,confirmRefundResponse,verifiedRefundList,refundActionAllowed,verifiedOpenObligations,verifiedAdvanceSummary,type AdvanceRequest,type AdvanceSummary,type Receipt,type OpenObligation,type RefundView,type RefundDecisionRequest} from "../../../lib/customer-advance-model";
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
 const [saleId,setSaleId]=useState(""),[allocationAmount,setAllocationAmount]=useState(""),[allocationNote,setAllocationNote]=useState("");
 const [refundAmount,setRefundAmount]=useState(""),[refundNote,setRefundNote]=useState(""),[refundAccount,setRefundAccount]=useState("");
 const [decision,setDecision]=useState<{refundId:string;action:RefundDecisionRequest["action"]}|null>(null),[decisionNote,setDecisionNote]=useState(""),[handedOver,setHandedOver]=useState(false);
 const [pending,setPending]=useState<AdvanceRequest|null>(null),[ready,setReady]=useState(false),[recoveryError,setRecoveryError]=useState<string|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[notice,setNotice]=useState<string|null>(null);
 const locked=useRef(false),mounted=useRef(true),key=advanceRecoveryKey(accountId,actor),endpoint="/v1/customers/advances";
 const scope="?businessId="+encodeURIComponent(actor.businessId)+"&branchId="+encodeURIComponent(actor.branchId);
 const ledger=useApiFetch<unknown>(online&&customerId?endpoint+scope+"&customerId="+encodeURIComponent(customerId):null);
 const obligations=useApiFetch<unknown>(online&&customerId?endpoint+"/obligations"+scope+"&customerId="+encodeURIComponent(customerId):null);
 const refunds=useApiFetch<unknown>(online&&customerId?endpoint+"/refunds"+scope+"&customerId="+encodeURIComponent(customerId):null);
 const treasury=useApiFetch<{accounts:CashAccount[]}>(online?"/v1/money-accounts"+scope:null);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(()=>{try{const r=decodeAdvanceRequest(window.sessionStorage.getItem(key),key);setPending(r);if(r)setCustomerId(r.customerId);setReady(true);setRecoveryError(null);}catch(e){setRecoveryError(e instanceof Error?e.message:"Receipt recovery unavailable.");}},[key]);
 let summary:AdvanceSummary|null=null,verificationError:string|null=null;
 try{if(online&&customerId&&!ledger.loading&&!ledger.error&&ledger.data)summary=verifiedAdvanceSummary(ledger.data,{businessId:actor.businessId,branchId:actor.branchId,customerId,currencyCode:currency});}catch(e){verificationError=e instanceof Error?e.message:"Invalid advance balance.";}
 let debts:OpenObligation[]|null=null,debtError:string|null=null;
 try{if(online&&customerId&&!obligations.loading&&!obligations.error&&obligations.data)debts=verifiedOpenObligations(obligations.data,{businessId:actor.businessId,branchId:actor.branchId,customerId,currencyCode:currency});}catch(e){debtError=e instanceof Error?e.message:"Invalid open sale debts.";}
 let refundList:ReturnType<typeof verifiedRefundList>|null=null,refundError:string|null=null;
 try{if(online&&customerId&&!refunds.loading&&!refunds.error&&refunds.data)refundList=verifiedRefundList(refunds.data,{businessId:actor.businessId,branchId:actor.branchId,customerId,currencyCode:currency});}catch(e){refundError=e instanceof Error?e.message:"Refund list unavailable.";}
 const refundReady=Boolean(summary&&refundList&&summary.reservedMinor===refundList.reservedMinor);
 const selectedDebt=debts?.find(d=>d.saleId===saleId);
 const accounts=(Array.isArray(treasury.data?.accounts)?treasury.data.accounts:[]).filter(a=>a.businessId===actor.businessId&&(a.branchId===null||a.branchId===actor.branchId)&&a.active&&a.method==="CASH"&&a.currencyCode===currency);
 const customer=customers.find(c=>c.id===customerId);
 const disabled=!online||!ready||Boolean(recoveryError)||busy||Boolean(pending);
 const canCreate=!disabled&&Boolean(summary&&customer?.active)&&!treasury.loading&&!treasury.error&&accounts.some(a=>a.id===moneyAccountId);
 const canAllocate=!disabled&&Boolean(summary&&summary.availableMinor>0&&customer?.active&&selectedDebt)&&!debtError;
 const canRequestRefund=!disabled&&refundReady&&Boolean(summary&&summary.availableMinor>0&&summary.reservedMinor===0&&customer?.active)&&!treasury.loading&&!treasury.error&&accounts.some(a=>a.id===refundAccount);
 const money=(minor:number)=>currency+" "+(formatMoneyInput(minor,currency)??"Unavailable");
 const date=(s:string)=>new Intl.DateTimeFormat("en-GH",{timeZone:zone,dateStyle:"medium",timeStyle:"short"}).format(new Date(s));
 const refresh=()=>{ledger.refetch();treasury.refetch();obligations.refetch();refunds.refetch();};
 async function send(r:AdvanceRequest){
  if(!online||locked.current||!ready||recoveryError)return;
  locked.current=true;setBusy(true);setError(null);setNotice(null);
  try{
   const client=getOfflineQueue(),current=()=>mounted.current&&salonActorMatches(actor,client.sessions.load());
   if(!current())throw new Error("Workspace changed. Return to the original account.");
   saveAdvanceRequest(window.sessionStorage,key,r);setPending(r);
   const isReceipt="cashReceived" in r;
   const suffix="refundKind" in r?r.refundKind==="REQUEST"?"/refunds":"/refunds/"+encodeURIComponent(r.refundId)+"/decision":isReceipt?"":"/allocate";
   const body="refundKind" in r?r.refundKind==="REQUEST"?{customerId:r.customerId,moneyAccountId:r.moneyAccountId,commandId:r.commandId,expectedAdvanceRevision:r.expectedAdvanceRevision,amountMinor:r.amountMinor,note:r.note}:{commandId:r.commandId,expectedRevision:r.expectedRevision,action:r.action,note:r.note,...(r.action==="PAY"?{expectedAdvanceRevision:r.expectedAdvanceRevision,cashHandedOver:r.cashHandedOver}: {})}:r;
   const response=await client.authenticatedFetch(endpoint+suffix+scope,{method:"POST",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
   if(!current())return;
   if(!response.ok){
    const body=await response.json().catch(()=>null) as {error?:string;message?:string}|null;
    if(!current())return;
    if([400,404,409].includes(response.status)&&["INVALID_SCOPE","INVALID_ADVANCE","CUSTOMER_UNAVAILABLE","COMMAND_CONFLICT","REVISION_CONFLICT","ADVANCE_CONFLICT","BRANCH_NOT_FOUND","CASHBOOK_INVALID","SALE_UNAVAILABLE","INSUFFICIENT_BALANCE","REFUND_PENDING","REFUND_NOT_FOUND","REFUND_INDEPENDENCE_REQUIRED","CASH_ACCOUNT_UNAVAILABLE"].includes(body?.error??"")){
     clearAdvanceRequest(window.sessionStorage,key,r);setPending(null);setError(body?.message??"Advance movement rejected.");refresh();return;
    }
    throw new Error("Advance confirmation unavailable. Retry the original request.");
   }
   const payload:unknown=await response.json();if(!current())return;
   const confirmed="refundKind" in r?confirmRefundResponse(payload,r,actor,currency):"cashReceived" in r?confirmAdvanceReceipt(payload,r,actor,currency):confirmAdvanceAllocation(payload,r,actor,currency);
   clearAdvanceRequest(window.sessionStorage,key,r);setPending(null);setNotice(confirmed.replayed?"Previous advance movement confirmed.":"refundKind" in r?r.refundKind==="REQUEST"?"Refund requested; awaiting independent approval.":r.action==="PAY"?"Cash refund recorded.":"Refund decision recorded.":isReceipt?"Cash advance recorded.":"Advance applied to sale.");
   setAmount("");setNote("");setAttested(false);setSaleId("");setAllocationAmount("");setAllocationNote("");setRefundAmount("");setRefundNote("");setDecision(null);setDecisionNote("");setHandedOver(false);refresh();
  }catch(e){if(mounted.current)setError(e instanceof Error?e.message:"Receipt confirmation unavailable.");}
  finally{locked.current=false;if(mounted.current)setBusy(false);}
 }
 function submit(e:FormEvent){
  e.preventDefault();if(!canCreate||!summary||!attested)return;
  const minor=parseMoneyInput(amount,currency);
  if(minor===null||minor<=0||!note.trim()||note.trim().length>500){setError("Enter a positive cash amount and receipt note.");return;}
  void send({customerId,moneyAccountId,commandId:crypto.randomUUID(),expectedRevision:summary.revision,amountMinor:minor,note:note.trim(),cashReceived:true});
 }
 function allocate(e:FormEvent){
  e.preventDefault();if(!canAllocate||!summary||!selectedDebt)return;
  const minor=parseMoneyInput(allocationAmount,currency);
  if(minor===null||minor<=0||minor>Math.min(summary.availableMinor,selectedDebt.openMinor)||!allocationNote.trim()||allocationNote.trim().length>500){setError("Choose an amount within the available advance and outstanding sale balance, with a reason.");return;}
  void send({customerId,saleId,commandId:crypto.randomUUID(),expectedRevision:summary.revision,amountMinor:minor,note:allocationNote.trim()});
 }
 function requestRefund(e:FormEvent){
  e.preventDefault();if(!canRequestRefund||!summary)return;
  const minor=parseMoneyInput(refundAmount,currency);
  if(minor===null||minor<=0||minor>summary.availableMinor||!refundNote.trim()||refundNote.trim().length>500){setError("Enter an available refund amount and reason.");return;}
  void send({refundKind:"REQUEST",customerId,moneyAccountId:refundAccount,commandId:crypto.randomUUID(),expectedAdvanceRevision:summary.revision,amountMinor:minor,note:refundNote.trim()});
 }
 function decide(r:RefundView,action:RefundDecisionRequest["action"]){
  if(disabled||!refundReady||!summary||!refundActionAllowed(r,actor.staffId,action)||!decisionNote.trim()||decisionNote.trim().length>500||(action==="PAY"&&!handedOver))return;
  void send({refundKind:"DECISION",customerId,refundId:r.refundId,moneyAccountId:r.moneyAccountId,amountMinor:r.amountMinor,commandId:crypto.randomUUID(),expectedRevision:r.revision,action,note:decisionNote.trim(),...(action==="PAY"?{expectedAdvanceRevision:summary.revision,cashHandedOver:true as const}:{})});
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
  <div className={styles.toolbar}><label>Customer<select aria-label="Customer" disabled={busy||Boolean(pending)} value={customerId} onChange={e=>{setCustomerId(e.target.value);setSaleId("");setAllocationAmount("");setAllocationNote("");setRefundAmount("");setRefundNote("");setDecision(null);setDecisionNote("");setHandedOver(false);setAttested(false);setNotice(null);setError(null);}}><option value="">Select customer</option>{customers.map(c=><option key={c.id} value={c.id}>{c.name}{c.active?"":" (inactive)"}</option>)}</select></label></div>
  {!online?<p className={styles.warning} role="status">Offline — reconnect to review or record advances.</p>:null}
  {error||recoveryError||verificationError?<p className={styles.warning} role="alert">{error??recoveryError??verificationError}</p>:null}
  {notice?<p className={styles.success} role="status">{notice}</p>:null}
  {pending?<div className={styles.panel}><strong>{"refundKind" in pending?"Unconfirmed refund operation":"cashReceived" in pending?"Unconfirmed cash receipt":"Unconfirmed advance allocation"}</strong><p>Retry the original movement. Do not collect or hand over cash again, or create a replacement. This tab retains the request across reloads.</p><Button variant="primary" disabled={!online||busy} onClick={()=>void send(pending)}>Retry same {"refundKind" in pending?"refund operation":"cashReceived" in pending?"receipt":"allocation"}</Button></div>:null}
  {online&&customerId&&ledger.loading?<StatePanel variant="loading" title="Loading advance balance"/>:null}
  {online&&ledger.error?<StatePanel variant="error" title="Advance balance unavailable" text={ledger.error} actionLabel="Retry" onAction={refresh}/>:null}
  {summary?<div className={styles.panel}><h2>Unallocated advance liability</h2><strong>{money(summary.balanceMinor)}</strong><p className={styles.muted}>Separate from customer credit and unpaid sales.</p><p>Received: {money(summary.receivedMinor)} · Allocated: {money(summary.allocatedMinor)} · Refunded: {money(summary.refundedMinor)}</p><p>Reserved for refund: {money(summary.reservedMinor)} · Available: {money(summary.availableMinor)}</p></div>:null}
  <form className={styles.panel} onSubmit={submit}><h2>Record cash advance</h2><fieldset disabled={disabled||!summary||!customer?.active}>
   <div className={styles.fields}><label>Cash account<select aria-label="Cash account" required value={moneyAccountId} onChange={e=>setMoneyAccountId(e.target.value)}><option value="">Select cash account</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label><label>Amount ({currency})<input aria-label="Advance amount" required inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)}/></label><label>Receipt note<input aria-label="Receipt note" required maxLength={500} value={note} onChange={e=>setNote(e.target.value)}/></label></div>
   {treasury.error?<p role="status" className={styles.warning}>Cash accounts unavailable.</p>:null}
   <label style={{display:"flex",alignItems:"center",gap:8}}><input style={{width:20,minHeight:20}} type="checkbox" checked={attested} onChange={e=>setAttested(e.target.checked)}/>I confirm physical cash has been received.</label>
   <Button variant="primary" type="submit" disabled={!canCreate||!attested}>Record cash advance</Button>
  </fieldset></form>
  {summary?<form className={styles.panel} onSubmit={allocate}><h2>Apply advance to a posted sale</h2><p className={styles.muted}>Reduces the existing sale debt and advance liability. No new cash or sales revenue is recorded.</p>
   <fieldset disabled={disabled||!summary.availableMinor||!customer?.active||Boolean(debtError)||!debts}>
    <div className={styles.fields}>
     <label>Outstanding sale<select aria-label="Outstanding sale" required value={saleId} onChange={e=>{setSaleId(e.target.value);setAllocationAmount("");}}><option value="">Select posted sale</option>{(debts??[]).map(d=><option key={d.saleId} value={d.saleId}>{d.saleId.slice(0,8)} · {date(d.issuedAt)} · {money(d.openMinor)} due</option>)}</select></label>
     <label>Allocation amount ({currency})<input aria-label="Allocation amount" required inputMode="decimal" value={allocationAmount} onChange={e=>setAllocationAmount(e.target.value)}/></label>
     <label>Allocation reason<input aria-label="Allocation reason" required maxLength={500} value={allocationNote} onChange={e=>setAllocationNote(e.target.value)}/></label>
    </div>
    {selectedDebt?<p className={styles.muted}>Maximum available: {money(Math.min(summary.availableMinor,selectedDebt.openMinor))}</p>:null}
    <Button variant="primary" type="submit" disabled={!canAllocate}>Apply advance</Button>
   </fieldset>
   {debtError||obligations.error?<p role="status" className={styles.warning}>{debtError??obligations.error}</p>:debts?.length===0?<p className={styles.muted}>No outstanding posted sales for this branch.</p>:null}
  </form>:null}
  {summary?<div className={styles.panel}><h2>Unused cash advance refunds</h2><p className={styles.muted}>A request reserves funds but does not pay them out. A different authorized staff member must approve; actual cash handover must be recorded by someone other than the approver.</p>
   {refundError||refunds.error?<p role="status" className={styles.warning}>{refundError??refunds.error}</p>:!refundReady?<p className={styles.muted}>Waiting for matching refund and liability evidence. Refresh if this persists.</p>:null}
   <form onSubmit={requestRefund}><fieldset disabled={disabled||!refundReady||summary.reservedMinor>0||!summary.availableMinor||!customer?.active}><div className={styles.fields}>
    <label>Refund cash account<select aria-label="Refund cash account" required value={refundAccount} onChange={e=>setRefundAccount(e.target.value)}><option value="">Select account</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
    <label>Refund amount ({currency})<input aria-label="Refund amount" required inputMode="decimal" value={refundAmount} onChange={e=>setRefundAmount(e.target.value)}/></label>
    <label>Refund reason<input aria-label="Refund reason" required maxLength={500} value={refundNote} onChange={e=>setRefundNote(e.target.value)}/></label>
   </div><Button type="submit" variant="primary" disabled={!canRequestRefund}>Request refund</Button></fieldset></form>
   {refundList?.hasMore?<p className={styles.muted}>Active refund and latest historical requests shown.</p>:null}
   <div className={styles.grid}>{refundList?.items.map(r=><article className={styles.card} key={r.refundId}>
    <strong>{money(r.amountMinor)} · {({REQUESTED:"Awaiting approval",APPROVE:"Approved — not yet paid",REJECT:"Rejected",CANCEL:"Cancelled",PAY:"Cash handover recorded"})[r.state]}</strong><p>{r.note}</p><p className={styles.muted}>{date(r.requestedAt)}</p>
    <div className={styles.actions}>{(["APPROVE","REJECT","CANCEL","PAY"] as const).filter(action=>refundActionAllowed(r,actor.staffId,action)).map(action=><Button key={action} variant={action==="PAY"?"primary":"outline"} disabled={disabled||!refundReady} onClick={()=>{setDecision({refundId:r.refundId,action});setDecisionNote("");setHandedOver(false);}}>{({APPROVE:"Approve",REJECT:"Reject",CANCEL:"Cancel request",PAY:"Record cash handover"})[action]}</Button>)}</div>
    {decision?.refundId===r.refundId&&refundActionAllowed(r,actor.staffId,decision.action)?<div><label>Decision reason<input aria-label="Refund decision reason" maxLength={500} value={decisionNote} onChange={e=>setDecisionNote(e.target.value)}/></label>
     {decision.action==="PAY"?<><p className={styles.warning}>Only confirm after independently checking the original approved cash account and physically handing over the exact cash amount. This records the handover; it does not transfer money.</p><label style={{display:"flex",alignItems:"center",gap:8}}><input type="checkbox" style={{width:20,minHeight:20}} checked={handedOver} onChange={e=>setHandedOver(e.target.checked)}/>I confirm the approved cash was handed to the customer.</label></>:null}
     <div className={styles.actions}><Button variant="primary" disabled={disabled||!refundReady||!decisionNote.trim()||(decision.action==="PAY"&&!handedOver)} onClick={()=>decide(r,decision.action)}>Confirm decision</Button><Button variant="ghost" onClick={()=>{setDecision(null);setHandedOver(false);}}>Back</Button></div>
    </div>:null}
   </article>)}</div>
  </div>:null}
  {summary?<div className={styles.panel}><h2>Advance history</h2>{summary.hasOlderReceipts?<p>Latest movements and up to 100 receipts shown; balance includes older activity.</p>:null}{summary.receipts.length===0?<p className={styles.muted}>No advance receipts yet.</p>:null}
   <div className={styles.grid}>{summary.movements.filter(r=>r.kind==="REFUND_UNUSED").map(r=><article className={styles.card} key={r.sourceId}><strong>{money(r.amountMinor)} refunded</strong><p className={styles.muted}>{date(r.occurredAt)} · Cash refund</p><p className={styles.muted}>Balance after refund: {money(r.balanceAfterMinor)}</p><p>{r.reason}</p></article>)}{summary.movements.filter(r=>r.kind==="ALLOCATE_TO_POSTED_SALE").map(r=><article className={styles.card} key={r.sourceId}><strong>{money(r.amountMinor)} applied to sale</strong><p className={styles.muted}>{date(r.occurredAt)} · Non-cash allocation</p><p className={styles.muted}>Balance after allocation: {money(r.balanceAfterMinor)}</p><p>{r.reason}</p></article>)}{summary.receipts.map(r=><article className={styles.card} key={r.sourceId}><strong>{money(r.amountMinor)}</strong><p className={styles.muted}>{date(r.occurredAt)} · Cash receipt</p><p className={styles.muted}>Balance after receipt: {money(r.balanceAfterMinor)}</p><p>{r.reason}</p><Button variant="outline" disabled={disabled} onClick={()=>printReceipt(r)}>Print receipt</Button></article>)}</div>
  </div>:null}
 </section>;
}
