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
import {verifyTabList,verifyCandidates,tabKey,decodeTabCommand,saveTabCommand,clearTabCommand,confirmTabCommand,type Command} from "../../../lib/bar-tab-model";
import styles from "./salon-workspace.module.css";
export function BarTabWorkspace(){
 const {session,account,role,businessContext,queue,contextBusy,customers}=useWorkspace();
 if(!session||!account||contextBusy||businessContext?.business.id!==session.businessId)return <StatePanel variant="loading" title="Loading bar tabs"/>;
 if(!["OWNER","ADMIN","MANAGER"].includes(role)||businessContext.business.businessType!=="DRINKING_SPOT")return <StatePanel variant="error" title="Drinking-spot manager access required"/>;
 const branch=businessContext.branches.find(b=>b.id===session.branchId&&b.active);if(!branch)return <StatePanel variant="error" title="Active branch required"/>;
 const actor={businessId:session.businessId,branchId:session.branchId,staffId:session.staffId,clientId:session.clientId,role};
 return <Panel key={tabKey(account.id,actor)} actor={actor} accountId={account.id} currency={session.currencyCode} branch={branch.name} zone={branch.timezone} online={queue.online} customers={customers}/>;
}
function Panel({actor,accountId,currency,branch,zone,online,customers}:{actor:SalonActor;accountId:string;currency:string;branch:string;zone:string;online:boolean;customers:readonly {id:string;name:string;active:boolean}[]}){
 const [customerId,setCustomerId]=useState(""),[label,setLabel]=useState(""),[selectedId,setSelectedId]=useState(""),[saleId,setSaleId]=useState(""),[reason,setReason]=useState("");
 const [pending,setPending]=useState<Command|null>(null),[ready,setReady]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[recoveryError,setRecoveryError]=useState<string|null>(null),[notice,setNotice]=useState<string|null>(null);
 const key=tabKey(accountId,actor),endpoint="/v1/bar/tabs",scope="?businessId="+encodeURIComponent(actor.businessId)+"&branchId="+encodeURIComponent(actor.branchId),locked=useRef(false),mounted=useRef(true);
 const source=useApiFetch<unknown>(online?endpoint+scope:null);
 const candidateSource=useApiFetch<unknown>(online&&selectedId?endpoint+"/"+encodeURIComponent(selectedId)+"/candidates"+scope:null);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(()=>{try{const c=decodeTabCommand(window.sessionStorage.getItem(key),key);setPending(c);if(c)setSelectedId(c.tabId);setReady(true);}catch(e){setRecoveryError(e instanceof Error?e.message:"Tab recovery unavailable.");}},[key]);
 let data:ReturnType<typeof verifyTabList>|null=null,verifyError:string|null=null;
 try{if(online&&!source.loading&&!source.error&&source.data)data=verifyTabList(source.data,actor,currency);}catch(e){verifyError=e instanceof Error?e.message:"Invalid tab list.";}
 const selected=data?.tabs.find(t=>t.tabId===selectedId);
 let candidates:ReturnType<typeof verifyCandidates>|null=null,candidateError:string|null=null;
 try{if(online&&selected?.state==="OPEN"&&!candidateSource.loading&&!candidateSource.error&&candidateSource.data)candidates=verifyCandidates(candidateSource.data,actor,selectedId);}catch(e){candidateError=e instanceof Error?e.message:"Invalid sales list.";}
 const disabled=!online||!data||!ready||Boolean(recoveryError)||busy||Boolean(pending),money=(n:number)=>currency+" "+(formatMoneyInput(n,currency)??"Unavailable"),date=(s:string)=>new Intl.DateTimeFormat("en-GH",{timeZone:zone,dateStyle:"medium",timeStyle:"short"}).format(new Date(s));
 const customerName=(id:string)=>customers.find(c=>c.id===id)?.name??id;
 const refresh=()=>{source.refetch();candidateSource.refetch();};
 async function send(c:Command){
  if(!online||!ready||recoveryError||locked.current)return;
  locked.current=true;setBusy(true);setError(null);setNotice(null);
  try{
   const client=getOfflineQueue(),current=()=>mounted.current&&salonActorMatches(actor,client.sessions.load());if(!current())throw Error("Workspace changed.");
   saveTabCommand(window.sessionStorage,key,c);setPending(c);
   const path=c.kind==="OPEN"?"":"/"+encodeURIComponent(c.tabId)+(c.kind==="LINK"?"/sales":"/close");
   const body=c.kind==="OPEN"?{tabId:c.tabId,customerId:c.customerId,label:c.label}:c.kind==="LINK"?{saleId:c.saleId,commandId:c.commandId}:{commandId:c.commandId,note:c.note};
   const r=await client.authenticatedFetch(endpoint+path+scope,{method:"POST",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});if(!current())return;
   if(!r.ok){const b=await r.json().catch(()=>null) as {error?:string;message?:string}|null;if(!current())return;
    if([400,404,409].includes(r.status)&&["INVALID_SCOPE","INVALID_TAB","BRANCH_NOT_FOUND","TAB_CONFLICT","TAB_NOT_FOUND","TAB_CLOSED","TAB_LIMIT","TAB_UNPAID","COMMAND_CONFLICT","CUSTOMER_UNAVAILABLE","SALE_UNAVAILABLE"].includes(b?.error??"")){clearTabCommand(window.sessionStorage,key,c);setPending(null);setError(b?.message??"Tab change rejected.");refresh();return;}
    throw Error("Tab confirmation unavailable. Retry the original request.");
   }
   const payload:unknown=await r.json();if(!current())return;const result=confirmTabCommand(payload,c,actor,currency);clearTabCommand(window.sessionStorage,key,c);setPending(null);setSelectedId(result.tab.tabId);
   setNotice(result.replayed?"Previous tab change confirmed.":c.kind==="OPEN"?"Tab opened.":c.kind==="LINK"?"Posted sale linked.":"Tab closed.");setLabel("");setSaleId("");setReason("");refresh();
  }catch(e){if(mounted.current)setError(e instanceof Error?e.message:"Tab change unavailable.");}finally{locked.current=false;if(mounted.current)setBusy(false);}
 }
 function open(e:FormEvent){e.preventDefault();if(disabled||!customers.some(c=>c.id===customerId&&c.active)||!label.trim())return;void send({kind:"OPEN",tabId:crypto.randomUUID(),customerId,label:label.trim()});}
 function link(e:FormEvent){e.preventDefault();if(disabled||selected?.state!=="OPEN"||!candidates?.some(x=>x.saleId===saleId))return;void send({kind:"LINK",tabId:selected.tabId,saleId,commandId:crypto.randomUUID()});}
 function close(e:FormEvent){e.preventDefault();if(disabled||selected?.state!=="OPEN"||selected.openMinor!==0||!reason.trim())return;void send({kind:"CLOSE",tabId:selected.tabId,commandId:crypto.randomUUID(),note:reason.trim()});}
 return <section className={styles.shell}>
  <header className={styles.header}><div><p className={styles.eyebrow}>DRINKING SPOT · {branch}</p><h1>Bar tabs</h1><p className={styles.muted}>Group actual pay-later sales for a customer. Stock is consumed once at POS; tab balances follow the customer credit ledger.</p></div><div className={styles.actions}><Link href="/bar-tabs/containers">Bottles &amp; crates</Link><Button variant="outline" disabled={!online||busy} onClick={refresh}>Refresh</Button></div></header>
  {!online?<p className={styles.warning}>Offline — reconnect before changing tabs.</p>:null}{error||recoveryError||verifyError?<p role="alert" className={styles.warning}>{error??recoveryError??verifyError}</p>:null}{notice?<p role="status" className={styles.success}>{notice}</p>:null}
  {pending?<div className={styles.panel}><strong>Unconfirmed tab change</strong><p>Retry the saved request, not a replacement.</p><Button variant="primary" disabled={!online||busy} onClick={()=>void send(pending)}>Retry same tab change</Button></div>:null}
  {source.loading&&online?<StatePanel variant="loading" title="Loading tabs"/>:null}{source.error?<StatePanel variant="error" title="Tabs unavailable" text={source.error} actionLabel="Retry" onAction={refresh}/>:null}
  <form className={styles.panel} onSubmit={open}><h2>Open tab</h2><fieldset disabled={disabled}><div className={styles.fields}><label>Customer<select required aria-label="Tab customer" value={customerId} onChange={e=>setCustomerId(e.target.value)}><option value="">Select customer</option>{customers.filter(c=>c.active).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label><label>Table or tab label<input required maxLength={80} aria-label="Tab label" value={label} onChange={e=>setLabel(e.target.value)} placeholder="Table A"/></label></div><p className={styles.muted}>An active customer with an approved credit limit is required. <Link href="/customers">Manage customers</Link>.</p><Button type="submit" variant="primary" disabled={disabled||!customerId||!label.trim()}>Open tab</Button></fieldset></form>
  {data?<div className={styles.panel}><h2>Open and recent tabs</h2>{data.hasMore?<p>Latest 100 tabs shown, open tabs first.</p>:null}<div className={styles.grid}>{data.tabs.map(t=><article className={styles.card} key={t.tabId}><strong>{t.label} · {t.state==="OPEN"?"Open":"Closed"}</strong><p>{customerName(t.customerId)}</p><p>Outstanding: {money(t.openMinor)}</p><Button variant="outline" disabled={busy||Boolean(pending)} onClick={()=>{setSelectedId(t.tabId);setSaleId("");setReason("");}}>View {t.label}</Button></article>)}</div></div>:null}
  {selected?<div className={styles.panel}><h2>{selected.label} · {customerName(selected.customerId)}</h2><p>Original credit: {money(selected.originalMinor)} · Outstanding: {money(selected.openMinor)}</p><p className={styles.muted}>Opened {date(selected.openedAt)}</p>
   {selected.state==="OPEN"?<><p><Link href="/sell">Post a pay-later sale at POS</Link> · <Link href="/customers">Record customer payment</Link></p><p className={styles.muted}>Use the same customer when selling. Then refresh and link the posted sale here. Customer payments settle older debts first; this tab reflects the actual remaining obligations. Advance allocations can target a specific posted sale.</p>
   <form onSubmit={link}><fieldset disabled={disabled||!candidates}><label>Unlinked posted credit sale<select required aria-label="Unlinked posted credit sale" value={saleId} onChange={e=>setSaleId(e.target.value)}><option value="">Select sale</option>{candidates?.map(x=><option key={x.saleId} value={x.saleId}>{date(x.completedAt)} · {money(x.openMinor)} due · {x.saleId.slice(0,8)}</option>)}</select></label><Button variant="primary" type="submit" disabled={disabled||!saleId||!candidates?.some(x=>x.saleId===saleId)}>Link posted sale</Button></fieldset></form>
   {candidateError||candidateSource.error?<p role="status" className={styles.warning}>{candidateError??candidateSource.error}</p>:null}
   <form onSubmit={close}><fieldset disabled={disabled||selected.openMinor!==0}><label>Closing note<input required aria-label="Closing note" maxLength={250} value={reason} onChange={e=>setReason(e.target.value)}/></label><Button variant="primary" type="submit" disabled={disabled||selected.openMinor!==0||!reason.trim()}>Close tab</Button></fieldset></form></>:null}
   <h2>Linked credit sales</h2>{selected.sales.length===0?<p>No linked sales.</p>:null}{selected.sales.map(x=><article className={styles.card} key={x.saleId}><p>{x.saleId.slice(0,8)} · {date(x.linkedAt)}</p><p>Original: {money(x.originalMinor)} · Due: {money(x.openMinor)}</p></article>)}
  </div>:null}
 </section>;
}
