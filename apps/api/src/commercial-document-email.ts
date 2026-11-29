import {createHash} from "node:crypto";
import type {FastifyInstance} from "fastify";
import {authenticateAccessToken,AuthError} from "./auth/security.js";
import {requireBusinessRole,type BusinessRole} from "./auth/authorization.js";
import {withTransaction,type DatabasePool,type DatabaseClient} from "./db.js";
import {DocumentError,loadCommercialPdfSnapshot} from "./commercial-documents.js";
import {renderCommercialDocumentPdf} from "./sale-receipt-pdf.js";
import {documentEmailConfig,smtpSendVerifiedDocument,type VerifiedDocumentEmailJob,type SendResult} from "./supplier-document-delivery-worker.js";

const ROLES:readonly BusinessRole[]=["OWNER","ADMIN","MANAGER"];
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL=/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const enabled=()=>process.env.TRADEOS_COMMERCIAL_EMAIL_ENABLED==="true";
const digest=(b:Buffer)=>createHash("sha256").update(b).digest("hex");
class EmailError extends Error{
 constructor(message:string,readonly statusCode=409,readonly code="COMMERCIAL_EMAIL_CONFLICT"){super(message);}
}
function id(v:unknown){if(typeof v!=="string"||!UUID.test(v))throw new EmailError("Valid identifier required",400,"COMMERCIAL_EMAIL_INVALID");return v.toLowerCase();}
function address(v:unknown){if(typeof v!=="string"||v.length>180||!EMAIL.test(v.trim())||/[\r\n]/.test(v))throw new EmailError("A valid recorded customer email is required",400,"COMMERCIAL_EMAIL_INVALID");return v.trim().toLowerCase();}
type Scope={businessId:string;branchId:string;documentId:string};
type Row={id:string;business_id:string;branch_id:string;document_id:string;client_request_id:string;document_revision:string;document_number:string;recipient_email:string;recipient_name:string;pdf_sha256:string;status:string;sender_email:string|null;created_at:Date;authorized_at:Date|null;accepted_at:Date|null;provider_message_id:string|null;last_error_code:string|null};
const fields="id,business_id,branch_id,document_id,client_request_id,document_revision::text AS document_revision,document_number,recipient_email,recipient_name,pdf_sha256,status,sender_email,created_at,authorized_at,accepted_at,provider_message_id,last_error_code";
function view(r:Row){return {id:r.id,documentId:r.document_id,clientRequestId:r.client_request_id,documentNumber:r.document_number,recipientEmail:r.recipient_email,status:r.status,pdfSha256:r.pdf_sha256,createdAt:r.created_at.toISOString(),authorizedAt:r.authorized_at?.toISOString()??null,acceptedAt:r.accepted_at?.toISOString()??null,providerMessageId:r.provider_message_id,lastErrorCode:r.last_error_code,deliveryConfirmed:false};}
async function audit(tx:DatabaseClient,s:Scope,deliveryId:string,event:string,staffId:string|null,payload:object={}){
 await tx.query(`INSERT INTO audit_events(business_id,branch_id,actor_staff_id,event_type,entity_type,entity_id,payload) VALUES($1,$2,$3,$4,'COMMERCIAL_DOCUMENT_EMAIL',$5,$6::jsonb)`,[s.businessId,s.branchId,staffId,event,deliveryId,JSON.stringify({documentId:s.documentId,...payload})]);
}
async function doc(tx:DatabaseClient,s:Scope){
 const r=(await tx.query<{status:string;expires_at:Date|null;revision_text:string;customer_email_snapshot:string|null;customer_name_snapshot:string;customer_id:string|null;current_email:string|null;customer_active:boolean|null;branch_active:boolean;business_status:string}>(
 `SELECT d.status,d.expires_at,d.updated_at::text AS revision_text,d.customer_email_snapshot,d.customer_name_snapshot,d.customer_id,c.email AS current_email,c.is_active AS customer_active,br.is_active AS branch_active,b.status AS business_status
 FROM commercial_documents d JOIN branches br ON br.id=d.branch_id AND br.business_id=d.business_id JOIN businesses b ON b.id=d.business_id
 LEFT JOIN customers c ON c.id=d.customer_id AND c.business_id=d.business_id
 WHERE d.business_id=$1 AND d.branch_id=$2 AND d.id=$3 FOR UPDATE OF d`,[s.businessId,s.branchId,s.documentId])).rows[0];
 if(!r)throw new EmailError("Document unavailable",404,"COMMERCIAL_EMAIL_NOT_FOUND");
 return r;
}
function eligible(r:Awaited<ReturnType<typeof doc>>,recipient:string){
 if(r.status!=="ISSUED"||!r.branch_active||r.business_status!=="ACTIVE"||(r.expires_at&&r.expires_at.getTime()<=Date.now()))
  throw new EmailError("Only issued, unexpired documents in active branches can be emailed");
 if(address(r.customer_email_snapshot)!==recipient||(r.customer_id&&(!r.customer_active||address(r.current_email)!==recipient)))
  throw new EmailError("Recorded customer email changed. Review the original document.");
}
async function row(tx:DatabaseClient,s:Scope,deliveryId:string){
 const r=(await tx.query<Row>(`SELECT ${fields} FROM commercial_document_emails WHERE business_id=$1 AND branch_id=$2 AND document_id=$3 AND id=$4 FOR UPDATE`,[s.businessId,s.branchId,s.documentId,deliveryId])).rows[0];
 if(!r)throw new EmailError("Delivery unavailable",404,"COMMERCIAL_EMAIL_NOT_FOUND");return r;
}
type Input={businessId?:string;branchId?:string;clientRequestId?:string;recipientEmail?:string;recipientConfirmed?:boolean;consentConfirmed?:boolean;pdfSha256?:string};
export function registerCommercialEmailRoutes(app:FastifyInstance,pool:DatabasePool){
 const root="/v1/commercial-documents/:documentId/email-deliveries";
 const error=(reply:{code:(n:number)=>{send:(v:unknown)=>unknown}},e:unknown)=>{
  if(e instanceof EmailError||e instanceof AuthError||e instanceof DocumentError)return reply.code(e.statusCode).send({error:e.code,message:e.message});
  return reply.code(500).send({error:"COMMERCIAL_EMAIL_FAILED",message:"Could not complete email operation safely."});
 };
 async function access(header:string|undefined,documentId:unknown,input:Input|undefined){
  if(!enabled())throw new EmailError("Commercial email is disabled",404,"COMMERCIAL_EMAIL_DISABLED");
  const s={businessId:id(input?.businessId),branchId:id(input?.branchId),documentId:id(documentId)};
  const a=await requireBusinessRole(pool,await authenticateAccessToken(pool,header),s.businessId,ROLES);
  if(!a.staffId)throw new EmailError("Active staff required",403,"COMMERCIAL_EMAIL_STAFF_REQUIRED");
  return {s,staffId:a.staffId};
 }
 app.get<{Params:{documentId:string};Querystring:Input}>(root,async(req,reply)=>{
  try{const {s}=await access(req.headers.authorization,req.params.documentId,req.query);
   const deliveries=await withTransaction(pool,async tx=>{await doc(tx,s);return (await tx.query<Row>(`SELECT ${fields} FROM commercial_document_emails WHERE business_id=$1 AND branch_id=$2 AND document_id=$3 ORDER BY created_at DESC LIMIT 50`,[s.businessId,s.branchId,s.documentId])).rows.map(view);});
   return reply.header("Cache-Control","private, no-store").send({deliveries,senderReady:documentEmailConfig().ready,deliveryConfirmed:false});
  }catch(e){return error(reply,e);}
 });
 app.post<{Params:{documentId:string};Body:Input}>(root,async(req,reply)=>{
  try{const {s,staffId}=await access(req.headers.authorization,req.params.documentId,req.body);
   const key=id(req.body?.clientRequestId),recipient=address(req.body?.recipientEmail);
   const result=await withTransaction(pool,async tx=>{
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",["commercial-email:"+s.businessId]);
    const d=await doc(tx,s);
    const prior=(await tx.query<Row>(`SELECT ${fields} FROM commercial_document_emails WHERE business_id=$1 AND client_request_id=$2`,[s.businessId,key])).rows[0];
    if(prior){if(prior.document_id!==s.documentId||prior.branch_id!==s.branchId||prior.recipient_email!==recipient)throw new EmailError("Request key already used");return {delivery:view(prior),replay:true};}
    eligible(d,recipient);
    const active=await tx.query("SELECT 1 FROM commercial_document_emails WHERE document_id=$1 AND status<>'CANCELLED'",[s.documentId]);
    if(active.rowCount)throw new EmailError("An existing delivery must be reviewed; do not resend");
    const rate=await tx.query<{n:string}>("SELECT count(*)::text AS n FROM commercial_document_emails WHERE business_id=$1 AND created_at>now()-interval '1 hour'",[s.businessId]);
    if(Number(rate.rows[0]?.n)>=20)throw new EmailError("Preparation limit reached",429,"COMMERCIAL_EMAIL_RATE_LIMIT");
    const snapshot=await loadCommercialPdfSnapshot(tx,s.businessId,s.branchId,s.documentId,true);
    const pdf=await renderCommercialDocumentPdf(snapshot,"A5");
    if(pdf.length>2097152||pdf.subarray(0,5).toString()!=="%PDF-")throw new EmailError("PDF is unavailable or too large");
    const r=(await tx.query<Row>(`INSERT INTO commercial_document_emails(business_id,branch_id,document_id,client_request_id,created_by_staff_id,document_revision,document_number,recipient_email,recipient_name,pdf_bytes,pdf_sha256) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING ${fields}`,[s.businessId,s.branchId,s.documentId,key,staffId,d.revision_text,snapshot.documentNumber,recipient,d.customer_name_snapshot,pdf,digest(pdf)])).rows[0]!;
    await audit(tx,s,r.id,"COMMERCIAL_EMAIL_PREPARED",staffId);
    return {delivery:view(r),replay:false};
   });
   return reply.code(result.replay?200:201).header("Cache-Control","private, no-store").send(result);
  }catch(e){return error(reply,e);}
 });
 app.get<{Params:{documentId:string;deliveryId:string};Querystring:Input}>(root+"/:deliveryId/pdf",async(req,reply)=>{
  try{const {s}=await access(req.headers.authorization,req.params.documentId,req.query);
   const r=(await pool.query<{pdf_bytes:Buffer;pdf_sha256:string}>(`SELECT pdf_bytes,pdf_sha256 FROM commercial_document_emails WHERE business_id=$1 AND branch_id=$2 AND document_id=$3 AND id=$4`,[s.businessId,s.branchId,s.documentId,id(req.params.deliveryId)])).rows[0];
   if(!r||digest(r.pdf_bytes)!==r.pdf_sha256)throw new EmailError("Prepared PDF unavailable",404,"COMMERCIAL_EMAIL_NOT_FOUND");
   return reply.header("Content-Type","application/pdf").header("Content-Disposition",'attachment; filename="TradeOS-document.pdf"').header("X-Content-Type-Options","nosniff").header("Cache-Control","private, no-store").send(r.pdf_bytes);
  }catch(e){return error(reply,e);}
 });
 for(const action of ["authorize","cancel"] as const){
  app.post<{Params:{documentId:string;deliveryId:string};Body:Input}>(root+"/:deliveryId/"+action,async(req,reply)=>{
   try{const {s,staffId}=await access(req.headers.authorization,req.params.documentId,req.body);
    const deliveryId=id(req.params.deliveryId);
    const result=await withTransaction(pool,async tx=>{
     const d=await doc(tx,s),r=await row(tx,s,deliveryId);
     if(action==="cancel"){
      if(r.status==="CANCELLED")return view(r);
      if(!["PREPARED","QUEUED"].includes(r.status))throw new EmailError("A started delivery cannot be cancelled");
      await tx.query("UPDATE commercial_document_emails SET status='CANCELLED',updated_at=now() WHERE id=$1",[r.id]);
     }else{
      if(req.body?.recipientConfirmed!==true||req.body?.consentConfirmed!==true||address(req.body?.recipientEmail)!==r.recipient_email||req.body?.pdfSha256!==r.pdf_sha256)throw new EmailError("Confirm exact recipient, PDF and consent");
      if(r.status==="QUEUED"||r.status==="ACCEPTED")return view(r);
      if(r.status!=="PREPARED")throw new EmailError("Delivery requires review; do not resend");
      eligible(d,r.recipient_email);
      if(d.revision_text!==r.document_revision)throw new EmailError("Document changed; prepare a new PDF");
      const config=documentEmailConfig();
      if(!config.ready||!config.senderEmail)throw new EmailError("Verified sender is not ready",503,"COMMERCIAL_EMAIL_SENDER_NOT_READY");
      await tx.query("UPDATE commercial_document_emails SET status='QUEUED',sender_email=$2,authorized_at=now(),authorized_by_staff_id=$3,updated_at=now() WHERE id=$1",[r.id,config.senderEmail,staffId]);
     }
     await audit(tx,s,r.id,action==="cancel"?"COMMERCIAL_EMAIL_CANCELLED":"COMMERCIAL_EMAIL_AUTHORIZED",staffId,action==="authorize"?{pdfSha256:r.pdf_sha256,recipientConfirmed:true,consentConfirmed:true}:{});
     return view(await row(tx,s,r.id));
    });
    return reply.header("Cache-Control","private, no-store").send({delivery:result});
   }catch(e){return error(reply,e);}
  });
 }
}
type Job=Row&{pdf_bytes:Buffer;sender_email:string};
type Sender=(job:VerifiedDocumentEmailJob,attachment:{filename:string;content:Buffer})=>Promise<SendResult>;
export async function processCommercialEmailOnce(pool:DatabasePool,sender:Sender=smtpSendVerifiedDocument):Promise<"EMPTY"|"ACCEPTED"|"REVIEW_REQUIRED">{
 if(!enabled()||!documentEmailConfig().ready)return "EMPTY";
 const job=await withTransaction(pool,async tx=>{
  // Stale SENDING is uncertain, never automatically retried.
  const stale=await tx.query<Row>(`UPDATE commercial_document_emails SET status='REVIEW_REQUIRED',last_error_code='SMTP_OUTCOME_UNKNOWN',updated_at=now() WHERE status='SENDING' AND attempted_at<now()-interval '5 minutes' RETURNING ${fields}`);
  for(const r of stale.rows)await audit(tx,{businessId:r.business_id,branchId:r.branch_id,documentId:r.document_id},r.id,"COMMERCIAL_EMAIL_REVIEW_REQUIRED",null);
  // Revalidate the current document, branch, recipient and authorization at claim.
  const r=(await tx.query<Job>(`SELECT ${fields},pdf_bytes FROM commercial_document_emails WHERE status='QUEUED' ORDER BY created_at,id FOR UPDATE SKIP LOCKED LIMIT 1`)).rows[0];
  if(!r)return null;
  const s={businessId:r.business_id,branchId:r.branch_id,documentId:r.document_id};
  // Do not acquire document row locks after a delivery row lock: cancellation
  // uses the opposite order. Read eligibility from the current DB snapshot.
  const valid=await tx.query(`SELECT 1 FROM commercial_documents d JOIN branches br ON br.id=d.branch_id AND br.business_id=d.business_id JOIN businesses b ON b.id=d.business_id LEFT JOIN customers c ON c.id=d.customer_id AND c.business_id=d.business_id
  JOIN commercial_document_emails e ON e.document_id=d.id AND e.business_id=d.business_id AND e.branch_id=d.branch_id
  JOIN staff st ON st.id=e.authorized_by_staff_id AND st.business_id=e.business_id AND st.is_active=true
  JOIN business_memberships m ON m.staff_id=st.id AND m.business_id=st.business_id AND m.status='ACTIVE' AND m.role IN ('OWNER','ADMIN','MANAGER')
  WHERE e.id=$1 AND d.status='ISSUED' AND (d.expires_at IS NULL OR d.expires_at>now()) AND d.updated_at=e.document_revision AND br.is_active=true AND b.status='ACTIVE' AND lower(trim(d.customer_email_snapshot))=e.recipient_email AND (d.customer_id IS NULL OR (c.is_active=true AND lower(trim(c.email))=e.recipient_email)) AND e.authorized_at>now()-interval '24 hours' AND e.sender_email=$2`,[r.id,documentEmailConfig().senderEmail]);
  if(!valid.rowCount||digest(r.pdf_bytes)!==r.pdf_sha256){
   await tx.query("UPDATE commercial_document_emails SET status='CANCELLED',last_error_code='DELIVERY_RECONFIRM_REQUIRED',updated_at=now() WHERE id=$1",[r.id]);
   await audit(tx,s,r.id,"COMMERCIAL_EMAIL_RECONFIRM_REQUIRED",null);return null;
  }
  await tx.query("UPDATE commercial_document_emails SET status='SENDING',attempted_at=now(),updated_at=now() WHERE id=$1",[r.id]);
  await audit(tx,s,r.id,"COMMERCIAL_EMAIL_STARTED",null);return r;
 });
 if(!job)return "EMPTY";
 let accepted=false,reference="";
 try{const result=await sender({id:job.id,sender_email:job.sender_email,recipient_email:job.recipient_email,recipient_name:job.recipient_name,subject:"TradeOS document "+job.document_number.replace(/[\r\n]/g," "),body_text:"Please find your issued commercial document attached. This email is not a payment receipt."},{filename:"TradeOS-"+job.document_id+".pdf",content:job.pdf_bytes});reference=result.messageId.slice(0,255);accepted=result.accepted&&!!reference.trim();}catch{/* uncertain outcome */}
 return withTransaction(pool,async tx=>{
  const s={businessId:job.business_id,branchId:job.branch_id,documentId:job.document_id};
  const r=await row(tx,s,job.id);
  if(r.status!=="SENDING"){await audit(tx,s,r.id,"COMMERCIAL_EMAIL_LATE_SMTP_OUTCOME",null,{observedAcceptance:accepted,providerMessageId:reference||null});return "REVIEW_REQUIRED";}
  const state=accepted?"ACCEPTED":"REVIEW_REQUIRED";
  await tx.query("UPDATE commercial_document_emails SET status=$2,provider_message_id=$3,last_error_code=$4,accepted_at=CASE WHEN $2='ACCEPTED' THEN now() ELSE NULL END,updated_at=now() WHERE id=$1",[r.id,state,reference||null,accepted?null:"SMTP_OUTCOME_UNKNOWN"]);
  await audit(tx,s,r.id,accepted?"COMMERCIAL_EMAIL_ACCEPTED":"COMMERCIAL_EMAIL_REVIEW_REQUIRED",null);
  return state;
 });
}
export function startCommercialEmailScheduler(pool:DatabasePool){
 if(!enabled()||!documentEmailConfig().ready)return {stop(){}};
 let running=false;
 const tick=async()=>{if(running)return;running=true;try{for(let i=0;i<4;i++)if(await processCommercialEmailOnce(pool)==="EMPTY")break;}catch{console.error("Commercial email scheduler encountered an error");}finally{running=false;}};
 const timer=setInterval(()=>void tick(),15000);timer.unref();void tick();return {stop(){clearInterval(timer);}};
}
