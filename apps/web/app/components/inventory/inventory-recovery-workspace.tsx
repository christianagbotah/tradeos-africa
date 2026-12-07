"use client";
import {useEffect,useRef,useState,type FormEvent} from "react";
import Link from "next/link";
import {formatMoneyInput} from "@tradeos/contracts";
import {useWorkspace} from "../workspace/use-workspace";
import {useApiFetch} from "../../../lib/use-api-fetch";
import {getOfflineQueue} from "../../../lib/offline-sync";
import {Button} from "../ui/button";
import {StatePanel} from "../ui/state-panel";
import {salonActorMatches,type SalonActor} from "../../../lib/salon-workspace-model";
import {parseRecoveryWeight,recoveryKey,decodeRecovery,saveRecovery,clearRecovery,verifyRecoveryList,confirmRecovery,type RecoveryRequest} from "../../../lib/inventory-recovery-model";
import styles from "../operations/salon-workspace.module.css";
export function InventoryRecoveryWorkspace(){
 const {session,account,role,businessContext,queue,contextBusy,refreshInventory}=useWorkspace();
 if(!session||!account||contextBusy||businessContext?.business.id!==session.businessId)return <StatePanel variant="loading" title="Loading measured recovery"/>;
 if(!["OWNER","ADMIN"].includes(role))return <StatePanel variant="error" title="Recovery approval access required"/>;
 const branch=businessContext.branches.find(b=>b.id===session.branchId&&b.active);
 if(!branch)return <StatePanel variant="error" title="Active branch required"/>;
 const actor={businessId:session.businessId,branchId:session.branchId,staffId:session.staffId,clientId:session.clientId,role};
 return <RecoveryPanel key={recoveryKey(account.id,actor)} actor={actor} accountId={account.id} online={queue.online} currency={session.currencyCode} branch={branch.name} zone={branch.timezone} onSaved={()=>void refreshInventory()}/>;
}
function RecoveryPanel({actor,accountId,online,currency,branch,zone,onSaved}:{actor:SalonActor;accountId:string;online:boolean;currency:string;branch:string;zone:string;onSaved:()=>void}){
 const [itemId,setItemId]=useState(""),[location,setLocation]=useState<RecoveryRequest["sourceLocation"]>("QUARANTINE"),[input,setInput]=useState(""),[recovered,setRecovered]=useState(""),[expense,setExpense]=useState(""),[note,setNote]=useState(""),[approved,setApproved]=useState(false);
 const [pending,setPending]=useState<RecoveryRequest|null>(null),[ready,setReady]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[recoveryError,setRecoveryError]=useState<string|null>(null),[notice,setNotice]=useState<string|null>(null);
 const key=recoveryKey(accountId,actor),endpoint="/v1/inventory/recoveries?businessId="+encodeURIComponent(actor.businessId)+"&branchId="+encodeURIComponent(actor.branchId),locked=useRef(false),mounted=useRef(true);
 const source=useApiFetch<unknown>(online?endpoint:null);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(()=>{try{const r=decodeRecovery(window.sessionStorage.getItem(key),key);setPending(r);setReady(true);}catch(e){setRecoveryError(e instanceof Error?e.message:"Recovery unavailable.");}},[key]);
 let data:ReturnType<typeof verifyRecoveryList>|null=null,verificationError:string|null=null;
 try{if(online&&!source.loading&&!source.error&&source.data)data=verifyRecoveryList(source.data,actor,currency);}catch(e){verificationError=e instanceof Error?e.message:"Recovery unavailable.";}
 const item=data?.items.find(i=>i.itemId===itemId),available=item?(location==="QUARANTINE"?item.quarantineKg:item.damagedKg):null;
 const inputKg=parseRecoveryWeight(input),recoveredKg=parseRecoveryWeight(recovered);
 const valid=inputKg!==null&&recoveredKg!==null&&inputKg>0&&recoveredKg<=inputKg&&available!==null&&inputKg<=available;
 const disabled=!online||!data||!ready||Boolean(recoveryError)||busy||Boolean(pending);
 const money=(n:number)=>currency+" "+(formatMoneyInput(n,currency)??"Unavailable");
 const date=(s:string)=>new Intl.DateTimeFormat("en-GH",{timeZone:zone,dateStyle:"medium",timeStyle:"short"}).format(new Date(s));
 async function send(r:RecoveryRequest){
  if(!online||!ready||recoveryError||locked.current)return;
  locked.current=true;setBusy(true);setError(null);setNotice(null);
  try{
   const client=getOfflineQueue(),current=()=>mounted.current&&salonActorMatches(actor,client.sessions.load());
   if(!current())throw Error("Workspace changed.");
   saveRecovery(window.sessionStorage,key,r);setPending(r);
   const response=await client.authenticatedFetch(endpoint,{method:"POST",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify(r)});
   if(!current())return;
   if(!response.ok){const b=await response.json().catch(()=>null) as {error?:string;message?:string}|null;if(!current())return;
    if([400,404,409].includes(response.status)&&["INVALID_SCOPE","INVALID_RECOVERY","BRANCH_NOT_FOUND","RECOVERY_CONFLICT","COMMAND_CONFLICT","ITEM_UNAVAILABLE","EXPENSE_UNAVAILABLE","INSUFFICIENT_STOCK"].includes(b?.error??"")){clearRecovery(window.sessionStorage,key,r);setPending(null);setError(b?.message??"Recovery rejected.");source.refetch();return;}
    throw Error("Recovery confirmation unavailable. Retry the original request.");
   }
   const payload:unknown=await response.json();if(!current())return;
   const confirmed=confirmRecovery(payload,r,actor,currency);
   clearRecovery(window.sessionStorage,key,r);setPending(null);setNotice((confirmed.replayed?"Previous recovery confirmed.":"Recovery recorded.")+" Stock loss: "+money(confirmed.recovery.lossMinor));
   setInput("");setRecovered("");setNote("");setExpense("");setApproved(false);source.refetch();onSaved();
  }catch(e){if(mounted.current)setError(e instanceof Error?e.message:"Recovery unavailable.");}
  finally{locked.current=false;if(mounted.current)setBusy(false);}
 }
 function submit(e:FormEvent){e.preventDefault();if(disabled||!valid||!approved||!note.trim()||inputKg===null||recoveredKg===null||!item||(expense&&!data?.packingExpenses.some(x=>x.expenseId===expense)))return;void send({itemId,sourceLocation:location,commandId:crypto.randomUUID(),inputKg,recoveredKg,packingExpenseId:expense||null,note:note.trim(),approved:true});}
 return <section className={styles.shell}>
  <header className={styles.header}><div><p className={styles.eyebrow}>INVENTORY · {branch}</p><h1>Measured stock recovery</h1><p className={styles.muted}>Recover usable cement or other weighed product from quarantine. Only kg-based products are eligible.</p></div><div className={styles.actions}><Link href="/inventory">Inventory</Link><Button variant="outline" disabled={!online||busy} onClick={source.refetch}>Refresh</Button></div></header>
  {!online?<p role="status" className={styles.warning}>Offline — reconnect before approving recovery.</p>:null}
  {error||recoveryError||verificationError?<p role="alert" className={styles.warning}>{error??recoveryError??verificationError}</p>:null}
  {notice?<p role="status" className={styles.success}>{notice}</p>:null}
  {pending?<div className={styles.panel}><strong>Unconfirmed recovery</strong><p>Retry the original request, not a new stock adjustment.</p><Button variant="primary" disabled={!online||busy} onClick={()=>void send(pending)}>Retry same recovery</Button></div>:null}
  {online&&source.loading?<StatePanel variant="loading" title="Loading eligible stock"/>:null}
  {source.error?<StatePanel variant="error" title="Recovery unavailable" text={source.error} actionLabel="Retry" onAction={source.refetch}/>:null}
  <form className={styles.panel} onSubmit={submit}><h2>Approve measured recovery</h2><fieldset disabled={disabled}><div className={styles.fields}>
   <label>Product<select aria-label="Recovery product" required value={itemId} onChange={e=>{setItemId(e.target.value);setApproved(false);}}><option value="">Select kg-based product</option>{data?.items.map(i=><option key={i.itemId} value={i.itemId}>{i.name}</option>)}</select></label>
   <label>Source<select aria-label="Recovery source" value={location} onChange={e=>{setLocation(e.target.value as RecoveryRequest["sourceLocation"]);setApproved(false);}}><option value="QUARANTINE">Quarantine</option><option value="DAMAGED">Damaged</option></select></label>
   <label>Input weight (kg)<input aria-label="Input weight" inputMode="decimal" required value={input} onChange={e=>{setInput(e.target.value);setApproved(false);}}/></label>
   <label>Recovered weight (kg)<input aria-label="Recovered weight" inputMode="decimal" required value={recovered} onChange={e=>{setRecovered(e.target.value);setApproved(false);}}/></label>
   <label>Already posted packing expense<select aria-label="Packing expense" value={expense} onChange={e=>{setExpense(e.target.value);setApproved(false);}}><option value="">None / no expense linked</option>{data?.packingExpenses.map(x=><option key={x.expenseId} value={x.expenseId}>{x.description??"Expense"} · {money(x.amountMinor)} · {date(x.occurredAt)}</option>)}</select></label>
   <label>Inspection and approval note<input aria-label="Recovery note" maxLength={500} required value={note} onChange={e=>{setNote(e.target.value);setApproved(false);}}/></label>
  </div>{available!==null?<p>Source balance: {available} kg</p>:null}{valid&&inputKg!==null&&recoveredKg!==null?<p>Waste: {Number((inputKg-recoveredKg).toFixed(8))} kg</p>:null}
  <p className={styles.muted}>Server calculates stock value from actual carrying cost. Loss is a non-cash operating expense. Linked packing expense is not charged twice.</p>
  <label style={{display:"flex",alignItems:"center",gap:8}}><input type="checkbox" style={{width:20,minHeight:20}} checked={approved} onChange={e=>setApproved(e.target.checked)}/>I approve the measured weights and confirm recovered material is suitable for sale.</label>
  <Button variant="primary" type="submit" disabled={disabled||!valid||!approved||!note.trim()}>Approve recovery</Button></fieldset></form>
  {data?<div className={styles.panel}><h2>Recovery history</h2>{data.hasMore?<p>Latest 100 records shown.</p>:null}{data.recoveries.length===0?<p>No recovery recorded yet.</p>:null}<div className={styles.grid}>{data.recoveries.map(r=><article className={styles.card} key={r.recoveryId}><strong>{data.items.find(i=>i.itemId===r.itemId)?.name??r.itemId}</strong><p>{date(r.occurredAt)} · {r.sourceLocation}</p><p>{r.inputKg} kg input · {r.recoveredKg} kg recovered · {r.wasteKg} kg waste</p><p>Recovered value: {money(r.recoveredValueMinor)} · Loss: {money(r.lossMinor)}</p><p>Linked packing expense: {money(r.packingExpenseMinor)}</p><p>{r.note}</p></article>)}</div></div>:null}
 </section>;
}
