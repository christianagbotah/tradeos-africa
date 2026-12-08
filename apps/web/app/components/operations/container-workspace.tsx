"use client";
import {useEffect,useRef,useState,type FormEvent} from "react";
import Link from "next/link";
import {useWorkspace} from "../workspace/use-workspace";
import {useApiFetch} from "../../../lib/use-api-fetch";
import {getOfflineQueue} from "../../../lib/offline-sync";
import {Button} from "../ui/button";
import {StatePanel} from "../ui/state-panel";
import {salonActorMatches,type SalonActor} from "../../../lib/salon-workspace-model";
import {parseCount,isCustomerMovement,verifyContainers,containerKey,decodeContainer,saveContainer,clearContainer,confirmContainer,type Command,type Kind} from "../../../lib/container-workspace-model";
import styles from "./salon-workspace.module.css";
const labels:Record<Kind,string>={ISSUE:"Issue to customer",RETURN_USABLE:"Return usable",RETURN_DAMAGED:"Return damaged",ADD_USABLE:"Add physical containers",RETIRE_DAMAGED:"Retire damaged"};
export function ContainerWorkspace(){
 const {session,account,role,businessContext,queue,contextBusy,customers}=useWorkspace();
 if(!session||!account||contextBusy||businessContext?.business.id!==session.businessId)return <StatePanel variant="loading" title="Loading returnable containers"/>;
 if(!["OWNER","ADMIN","MANAGER"].includes(role)||businessContext.business.businessType!=="DRINKING_SPOT")return <StatePanel variant="error" title="Drinking-spot manager access required"/>;
 const branch=businessContext.branches.find(b=>b.id===session.branchId&&b.active);if(!branch)return <StatePanel variant="error" title="Active branch required"/>;
 const actor={businessId:session.businessId,branchId:session.branchId,staffId:session.staffId,clientId:session.clientId,role};
 return <Panel key={containerKey(account.id,actor)} actor={actor} accountId={account.id} branch={branch.name} zone={branch.timezone} online={queue.online} customers={customers}/>;
}
function Panel({actor,accountId,branch,zone,online,customers}:{actor:SalonActor;accountId:string;branch:string;zone:string;online:boolean;customers:readonly {id:string;name:string;active:boolean}[]}){
 const [code,setCode]=useState(""),[label,setLabel]=useState(""),[initial,setInitial]=useState(""),[poolId,setPoolId]=useState(""),[kind,setKind]=useState<Kind>("ISSUE"),[customerId,setCustomerId]=useState(""),[quantity,setQuantity]=useState(""),[note,setNote]=useState(""),[confirmed,setConfirmed]=useState(false);
 const [pending,setPending]=useState<Command|null>(null),[ready,setReady]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[recoveryError,setRecoveryError]=useState<string|null>(null),[notice,setNotice]=useState<string|null>(null);
 const key=containerKey(accountId,actor),endpoint="/v1/bar/containers",scope="?businessId="+encodeURIComponent(actor.businessId)+"&branchId="+encodeURIComponent(actor.branchId),locked=useRef(false),mounted=useRef(true);
 const source=useApiFetch<unknown>(online?endpoint+scope:null);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(()=>{try{setPending(decodeContainer(window.sessionStorage.getItem(key),key));setReady(true);}catch(e){setRecoveryError(e instanceof Error?e.message:"Container recovery unavailable.");}},[key]);
 let data:ReturnType<typeof verifyContainers>|null=null,verifyError:string|null=null;
 try{if(online&&!source.loading&&!source.error&&source.data)data=verifyContainers(source.data,actor);}catch(e){verifyError=e instanceof Error?e.message:"Container evidence unavailable.";}
 const disabled=!online||!ready||!data||Boolean(recoveryError)||busy||Boolean(pending),manage=["OWNER","ADMIN"].includes(actor.role);
 const selected=data?.pools.find(p=>p.poolId===poolId),held=data?.customerBalances.find(x=>x.poolId===poolId&&x.customerId===customerId)?.outstanding??0;
 const maximum=selected?kind==="ISSUE"?selected.usable:kind==="RETURN_USABLE"||kind==="RETURN_DAMAGED"?held:kind==="ADD_USABLE"?1000000-selected.total:selected.damaged:0;
 const n=parseCount(quantity),start=parseCount(initial),valid=Boolean(selected&&n!==null&&n>0&&n<=maximum&&note.trim()&&confirmed&&(!isCustomerMovement(kind)||customerId)&&((isCustomerMovement(kind))||manage));
 const name=(id:string|null)=>id?customers.find(c=>c.id===id)?.name??id:"Branch count",date=(s:string)=>new Intl.DateTimeFormat("en-GH",{timeZone:zone,dateStyle:"medium",timeStyle:"short"}).format(new Date(s));
 async function send(c:Command){
  if(!online||!ready||recoveryError||locked.current)return;locked.current=true;setBusy(true);setError(null);setNotice(null);
  try{const client=getOfflineQueue(),current=()=>mounted.current&&salonActorMatches(actor,client.sessions.load());if(!current())throw Error("Workspace changed.");
   saveContainer(window.sessionStorage,key,c);setPending(c);
   const body=c.kind==="POOL"?{poolId:c.poolId,code:c.code,label:c.label,initialUsable:c.initialUsable}:{poolId:c.poolId,customerId:c.customerId,commandId:c.commandId,kind:c.movement,quantity:c.quantity,note:c.note,physicalConfirmed:c.physicalConfirmed};
   const r=await client.authenticatedFetch(endpoint+(c.kind==="POOL"?"/pools":"/events")+scope,{method:"POST",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});if(!current())return;
   if(!r.ok){const b=await r.json().catch(()=>null) as {error?:string;message?:string}|null;if(!current())return;
    if([400,404,409].includes(r.status)&&["INVALID_SCOPE","INVALID_CONTAINER","BRANCH_NOT_FOUND","COUNT_CONFLICT","POOL_NOT_FOUND","CONTAINER_LIMIT","COMMAND_CONFLICT","CUSTOMER_UNAVAILABLE"].includes(b?.error??"")){clearContainer(window.sessionStorage,key,c);setPending(null);setError(b?.message??"Container movement rejected.");source.refetch();return;}
    throw Error("Container confirmation unavailable. Retry original request.");
   }
   const payload:unknown=await r.json();if(!current())return;const result=confirmContainer(payload,c,actor);clearContainer(window.sessionStorage,key,c);setPending(null);setPoolId(result.pool.poolId);
   setNotice(result.replayed?"Previous container change confirmed.":c.kind==="POOL"?"Container pool added.":"Physical movement recorded.");setCode("");setLabel("");setInitial("");setQuantity("");setNote("");setConfirmed(false);source.refetch();
  }catch(e){if(mounted.current)setError(e instanceof Error?e.message:"Container confirmation unavailable.");}finally{locked.current=false;if(mounted.current)setBusy(false);}
 }
 function setup(e:FormEvent){e.preventDefault();if(disabled||!manage||start===null||!label.trim()||!/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(code.trim().toUpperCase()))return;void send({kind:"POOL",poolId:crypto.randomUUID(),code:code.trim().toUpperCase(),label:label.trim(),initialUsable:start});}
 function move(e:FormEvent){e.preventDefault();if(disabled||!valid||n===null)return;void send({kind:"MOVE",poolId,customerId:isCustomerMovement(kind)?customerId:null,commandId:crypto.randomUUID(),movement:kind,quantity:n,note:note.trim(),physicalConfirmed:true});}
 return <section className={styles.shell}>
  <header className={styles.header}><div><p className={styles.eyebrow}>DRINKING SPOT · {branch}</p><h1>Returnable bottles &amp; crates</h1><p className={styles.muted}>Track separately counted reusable packaging in the branch, with customers or damaged. This does not post sales, product stock or refundable money.</p></div><div className={styles.actions}><Link href="/bar-tabs">Bar tabs</Link><Link href="/bar-tabs/containers/handover">Shift handover</Link><Button variant="outline" disabled={!online||busy} onClick={source.refetch}>Refresh</Button></div></header>
  {!online?<p className={styles.warning}>Offline — reconnect before changing custody.</p>:null}{error||recoveryError||verifyError?<p role="alert" className={styles.warning}>{error??recoveryError??verifyError}</p>:null}{notice?<p role="status" className={styles.success}>{notice}</p>:null}
  {pending?<div className={styles.panel}><strong>Unconfirmed container change</strong><p>Retry the saved request, not a replacement physical movement.</p><Button variant="primary" disabled={!online||busy} onClick={()=>void send(pending)}>Retry same container change</Button></div>:null}
  {source.loading&&online?<StatePanel variant="loading" title="Loading container counts"/>:null}{source.error?<StatePanel variant="error" title="Container counts unavailable" text={source.error} actionLabel="Retry" onAction={source.refetch}/>:null}
  {data?<div className={styles.panel}><h2>Physical counts</h2><div className={styles.grid}>{data.pools.map(p=><article className={styles.card} key={p.poolId}><strong>{p.label} · {p.code}</strong><p>Total: {p.total} · Usable: {p.usable}</p><p>With customers: {p.outstanding} · Damaged: {p.damaged}</p><Button variant="outline" disabled={disabled} onClick={()=>{setPoolId(p.poolId);setConfirmed(false);}}>Select {p.code}</Button></article>)}</div></div>:null}
  {manage?<form className={styles.panel} onSubmit={setup}><h2>Register counted pool</h2><fieldset disabled={disabled}><div className={styles.fields}><label>Code<input aria-label="Container code" maxLength={24} required value={code} onChange={e=>setCode(e.target.value)} placeholder="CRATE-01"/></label><label>Container name<input aria-label="Container name" maxLength={80} required value={label} onChange={e=>setLabel(e.target.value)}/></label><label>Initial usable count<input aria-label="Initial usable count" required inputMode="numeric" value={initial} onChange={e=>setInitial(e.target.value)}/></label></div><Button variant="primary" type="submit" disabled={disabled||start===null||!code.trim()||!label.trim()}>Add container pool</Button></fieldset></form>:null}
  <form className={styles.panel} onSubmit={move}><h2>Record physical movement</h2><fieldset disabled={disabled}><div className={styles.fields}>
   <label>Pool<select aria-label="Container pool" required value={poolId} onChange={e=>{setPoolId(e.target.value);setConfirmed(false);}}><option value="">Select pool</option>{data?.pools.map(p=><option key={p.poolId} value={p.poolId}>{p.label}</option>)}</select></label>
   <label>Movement<select aria-label="Container movement" value={kind} onChange={e=>{setKind(e.target.value as Kind);setCustomerId("");setConfirmed(false);}}>{(Object.keys(labels) as Kind[]).filter(k=>manage||isCustomerMovement(k)).map(k=><option key={k} value={k}>{labels[k]}</option>)}</select></label>
   {isCustomerMovement(kind)?<label>Customer<select aria-label="Container customer" required value={customerId} onChange={e=>{setCustomerId(e.target.value);setConfirmed(false);}}><option value="">Select customer</option>{customers.filter(c=>kind==="ISSUE"?c.active:data?.customerBalances.some(x=>x.poolId===poolId&&x.customerId===c.id)).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>:null}
   <label>Quantity<input aria-label="Container quantity" inputMode="numeric" required value={quantity} onChange={e=>{setQuantity(e.target.value);setConfirmed(false);}}/></label><label>Physical movement note<input aria-label="Container note" required maxLength={250} value={note} onChange={e=>{setNote(e.target.value);setConfirmed(false);}}/></label>
  </div><p>Maximum verified count: {maximum}</p><label style={{display:"flex",alignItems:"center",gap:8}}><input type="checkbox" style={{width:20,minHeight:20}} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>I confirm the actual physical container movement.</label><Button variant="primary" type="submit" disabled={disabled||!valid}>Record container movement</Button></fieldset></form>
  {data?<div className={styles.panel}><h2>Customer custody</h2>{data.customerBalances.length===0?<p>No containers held by customers.</p>:null}{data.customerBalances.map(x=><article className={styles.card} key={x.poolId+":"+x.customerId}><strong>{name(x.customerId)}</strong><p>{data.pools.find(p=>p.poolId===x.poolId)?.label} · {x.outstanding} outstanding</p></article>)}</div>:null}
  {data?<div className={styles.panel}><h2>Movement history</h2>{data.hasMore?<p>Latest 100 movements shown.</p>:null}{data.events.map(x=><article className={styles.card} key={x.eventId}><strong>{labels[x.kind]} · {x.quantity}</strong><p>{name(x.customerId)} · {date(x.occurredAt)}</p><p>{x.note}</p><p className={styles.muted}>{x.staffShiftId?"Shift attributed: "+x.staffShiftId.slice(0,8):"No active staff shift recorded"}</p></article>)}</div>:null}
 </section>;
}
