"use client";
import {useCallback,useEffect,useRef,useState} from "react";
import {readApiErrorMessage} from "../../../lib/auth-fetch";
import {downloadReceiptPdfFile} from "../../../lib/receipt-pdf";
import {useWorkspace} from "../workspace/use-workspace";
import styles from "./commercial-email-panel.module.css";

type Delivery={id:string;documentId:string;clientRequestId:string;recipientEmail:string;pdfSha256:string;status:"PREPARED"|"QUEUED"|"SENDING"|"ACCEPTED"|"REVIEW_REQUIRED"|"CANCELLED";deliveryConfirmed:false;createdAt:string};
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function valid(v:unknown,documentId:string):v is Delivery{
 if(!v||typeof v!=="object")return false;
 const d=v as Delivery;
 return UUID.test(d.id)&&d.documentId===documentId&&UUID.test(d.clientRequestId)&&typeof d.recipientEmail==="string"&&/^[0-9a-f]{64}$/.test(d.pdfSha256)&&d.deliveryConfirmed===false&&["PREPARED","QUEUED","SENDING","ACCEPTED","REVIEW_REQUIRED","CANCELLED"].includes(d.status);
}
export function CommercialEmailPanel({documentId,branchId,businessId,recipient,shareable}:{documentId:string;branchId:string;businessId:string;recipient:string|null;shareable:boolean}){
 const {session,account,queue}=useWorkspace();
 const [credential,setCredential]=useState({token:session?.accessToken,generation:0});
 if(credential.token!==session?.accessToken){setCredential({token:session?.accessToken,generation:credential.generation+1});return null;}
 if(!session||!account||!queue.online||session.businessId!==businessId||session.branchId!==branchId||!["OWNER","ADMIN","MANAGER"].includes(session.role))return null;
 return <EmailWorkspace key={JSON.stringify([credential.generation,account.id,session.clientId,session.staffId,businessId,branchId,documentId,recipient,shareable])} documentId={documentId} businessId={businessId} branchId={branchId} recipient={recipient} shareable={shareable} token={session.accessToken}/>;
}
function EmailWorkspace({documentId,businessId,branchId,recipient,shareable,token}:{documentId:string;businessId:string;branchId:string;recipient:string|null;shareable:boolean;token:string}){
 const root="/v1/commercial-documents/"+encodeURIComponent(documentId)+"/email-deliveries";
 const scope={businessId,branchId};
 const query="?"+new URLSearchParams(scope).toString();
 const [rows,setRows]=useState<Delivery[]>([]),[available,setAvailable]=useState(false),[ready,setReady]=useState(false),[busy,setBusy]=useState(false),[verified,setVerified]=useState(false);
 const [error,setError]=useState(""),[notice,setNotice]=useState(""),[reviewed,setReviewed]=useState<string|null>(null),[consent,setConsent]=useState(false),[confirmed,setConfirmed]=useState(false),[cancel,setCancel]=useState<string|null>(null);
 const live=useRef(false),lock=useRef(false),requestKey=useRef<string|null>(null),refreshGeneration=useRef(0);
 const fetchScoped=useCallback((path:string,init?:RequestInit)=>fetch(path,{...init,cache:"no-store",headers:{Authorization:"Bearer "+token,...(init?.body?{"Content-Type":"application/json"}:{})}}),[token]);
 const refresh=useCallback(async()=>{
  const attempt=++refreshGeneration.current;
  setVerified(false);
  const response=await fetchScoped(root+query);
  if(!live.current||attempt!==refreshGeneration.current)return;
  if(response.status===404){setAvailable(false);return;}
  if(!response.ok)throw new Error(await readApiErrorMessage(response));
  const result=await response.json();
  if(!Array.isArray(result.deliveries)||!result.deliveries.every((d:unknown)=>valid(d,documentId))||result.deliveryConfirmed!==false)throw new Error("Unexpected delivery response.");
  if(!live.current||attempt!==refreshGeneration.current)return;
  setRows(result.deliveries);setReady(result.senderReady===true);setAvailable(true);setVerified(true);
 },[documentId,fetchScoped,query,root]);
 useEffect(()=>{live.current=true;void refresh().catch(e=>{if(live.current)setError(e instanceof Error?e.message:"Could not load email history.");});return()=>{live.current=false;++refreshGeneration.current;};},[refresh]);
 async function run(action:()=>Promise<void>){
  if(lock.current||!live.current)return;lock.current=true;setBusy(true);setError("");setNotice("");
  try{await action();}catch(e){if(live.current){setVerified(false);setReviewed(null);setConsent(false);setConfirmed(false);setCancel(null);setError((e instanceof Error?e.message:"Email operation could not be confirmed.")+" Refresh the delivery history before taking another action.");}}
  finally{lock.current=false;if(live.current)setBusy(false);}
 }
 async function mutate(path:string,body:object,expected:Delivery["status"],prior?:Delivery){
  const res=await fetchScoped(path,{method:"POST",body:JSON.stringify({...scope,...body})});
  if(!res.ok)throw new Error(await readApiErrorMessage(res));
  const d=(await res.json()).delivery;
  if(!valid(d,documentId)||(prior&&(d.id!==prior.id||d.pdfSha256!==prior.pdfSha256))||d.status!==expected)throw new Error("Server status must be reviewed.");
  if(!live.current)return;
  setReviewed(null);setConsent(false);setConfirmed(false);setCancel(null);
  await refresh();
  if(live.current)setNotice(expected==="PREPARED"?"Private PDF prepared. Download and review before sending.":expected==="QUEUED"?"Queued for verified email transport. Delivery is not confirmed.":"Unsent email cancelled.");
 }
 const active=rows.find(d=>d.status!=="CANCELLED");
 if(!available&&!error)return null;
 return <section className={styles.panel} aria-label="Customer email delivery">
  <div className={styles.heading}><div><h3>Email document</h3><p>Private PDF attachment · verified sender</p></div><button type="button" disabled={busy} onClick={()=>void run(refresh)}>Refresh</button></div>
  {error?<p role="alert" className={styles.message}>{error}</p>:null}
  {notice?<p role="status" className={styles.message}>{notice}</p>:null}
  {available?<><p className={styles.message}>{ready?"Sender configured. Customer delivery is never inferred from SMTP acceptance.":"Sender not verified or enabled; email cannot be authorized."}</p>
   {!active&&shareable&&recipient?<button type="button" disabled={!verified||busy} onClick={()=>void run(async()=>{const key=requestKey.current??crypto.randomUUID();requestKey.current=key;await mutate(root,{clientRequestId:key,recipientEmail:recipient},"PREPARED");requestKey.current=null;})}>Prepare email PDF</button>:null}
   {!active&&shareable&&!recipient?<p>Record a customer email before issuing a document for email.</p>:null}
   {rows.map(d=><div key={d.id} className={styles.delivery}><div className={styles.heading}><strong>{d.recipientEmail}</strong><span>{d.status.replaceAll("_"," ")}</span></div>
    {d.status==="ACCEPTED"?<p>Accepted by email server. Recipient delivery is not confirmed.</p>:null}
    {d.status==="REVIEW_REQUIRED"?<p>Outcome uncertain. Review with the customer; automatic resend is blocked.</p>:null}
    {d.status==="PREPARED"&&shareable?<><button type="button" disabled={busy||!verified} onClick={()=>void run(async()=>{
      const response=await fetchScoped(root+"/"+d.id+"/pdf"+query);
      if(!response.ok)throw new Error(await readApiErrorMessage(response));
      const bytes=await response.arrayBuffer();
      if(bytes.byteLength>2097152||new TextDecoder().decode(bytes.slice(0,5))!=="%PDF-")throw new Error("Invalid PDF.");
      const sha=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))).map(n=>n.toString(16).padStart(2,"0")).join("");
      if(sha!==d.pdfSha256)throw new Error("PDF evidence does not match.");
      if(!live.current)return;downloadReceiptPdfFile(new File([bytes],"TradeOS-document.pdf",{type:"application/pdf"}));setReviewed(d.id);setConsent(false);setConfirmed(false);
    })}>Download exact PDF for review</button>
    {reviewed===d.id?<div className={styles.confirm}><label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>I reviewed the PDF and confirmed the recorded recipient.</label><label><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/>The customer expects this email.</label><button type="button" disabled={busy||!verified||!ready||!confirmed||!consent} onClick={()=>void run(()=>mutate(root+"/"+d.id+"/authorize",{recipientEmail:d.recipientEmail,pdfSha256:d.pdfSha256,recipientConfirmed:true,consentConfirmed:true},"QUEUED",d))}>Authorize email</button></div>:null}</>:null}
    {["PREPARED","QUEUED"].includes(d.status)?cancel===d.id?<div className={styles.confirm}><p>Cancel this unsent email?</p><button type="button" disabled={busy||!verified} onClick={()=>void run(()=>mutate(root+"/"+d.id+"/cancel",{},"CANCELLED",d))}>Confirm cancellation</button><button type="button" disabled={busy} onClick={()=>setCancel(null)}>Keep email</button></div>:<button type="button" disabled={busy||!verified} onClick={()=>setCancel(d.id)}>Cancel unsent email</button>:null}
   </div>)}</>:null}
 </section>;
}
