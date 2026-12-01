import { randomUUID } from "node:crypto";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { createPool } from "../src/db.js";
import {processCommercialEmailOnce} from "../src/commercial-document-email.js";

process.env.DATABASE_URL ??= "postgresql://tradeos:tradeos@127.0.0.1:5432/tradeos_ci";
const pool=createPool();
const app=buildApp(pool);
let mediaRoot="";const previousMediaRoot=process.env.MEDIA_STORAGE_ROOT;
beforeAll(async()=>{mediaRoot=await mkdtemp(join(tmpdir(),"tradeos-commercial-logo-test-"));process.env.MEDIA_STORAGE_ROOT=mediaRoot;await app.ready();});
beforeEach(async()=>{await pool.query("TRUNCATE TABLE app_users,businesses CASCADE");});
afterAll(async()=>{await app.close();await pool.end();if(mediaRoot)await rm(mediaRoot,{recursive:true,force:true});if(previousMediaRoot===undefined)delete process.env.MEDIA_STORAGE_ROOT;else process.env.MEDIA_STORAGE_ROOT=previousMediaRoot;});

async function owner(email:string) {
  const r=await app.inject({method:"POST",url:"/v1/auth/register",payload:{
    displayName:"Document Owner",email,password:"TradeOS-documents-123!",platform:"WEB",
    deviceKey:randomUUID(),appVersion:"test",
  }});
  expect(r.statusCode).toBe(201);
  return r.json<{session:{accessToken:string}}>().session.accessToken;
}
async function business(token:string,name:string) {
  const r=await app.inject({method:"POST",url:"/v1/onboarding/business",
    headers:{authorization:`Bearer ${token}`},
    payload:{name,businessType:"SERVICES",branchName:"Main"}});
  expect(r.statusCode).toBe(201);
  const result=r.json<{business:{id:string};branch:{id:string}}>();
  return {businessId:result.business.id,branchId:result.branch.id};
}
async function service(token:string,businessId:string,price:number) {
  const r=await app.inject({method:"POST",url:"/v1/catalog/items",
    headers:{authorization:`Bearer ${token}`},
    payload:{businessId,name:"Service item",kind:"SERVICE",
      units:[{code:"service",label:"Service",canSell:true,defaultSalePriceMinor:price}]}});
  expect(r.statusCode).toBe(201);
  return r.json<{item:{id:string}}>().item.id;
}
function payload(scope:{businessId:string;branchId:string},itemId:string,requestId=randomUUID()){
  return {...scope,clientRequestId:requestId,kind:"QUOTATION",
    customerName:"Retail Customer",notes:"Deliver within two working days",
    lines:[{itemId,saleUnitCode:"service",quantity:2.5}]};
}
function bearer(token:string){return {authorization:`Bearer ${token}`};}

describe("tenant-scoped commercial quotations and proformas",()=>{
  it.each(["QUOTATION","PROFORMA"] as const)("embeds only the current business-managed logo on %s on all paper formats including WebP",async kind=>{
    const token=await owner("brand-doc-"+kind.toLowerCase()+"@tradeos.test"),scope=await business(token,"Logo Test Business");
    const other=await owner("brand-other-"+kind.toLowerCase()+"@tradeos.test"),foreign=await business(other,"Other Brand");
    const upload=async(t:string,b:string,format:"png"|"jpeg"|"webp")=>{
      const boundary="tradeos-logo-"+randomUUID();
      const image=await sharp({create:{width:160,height:80,channels:3,background:"#168456"}}).toFormat(format).toBuffer();
      const mime="image/"+format;
      const body=Buffer.concat([Buffer.from("--"+boundary+"\r\nContent-Disposition: form-data; name=\"file\"; filename=\"logo."+format+"\"\r\nContent-Type: "+mime+"\r\n\r\n"),image,Buffer.from("\r\n--"+boundary+"--\r\n")]);
      const res=await app.inject({method:"POST",url:"/v1/businesses/"+b+"/logo",headers:{...bearer(t),"content-type":"multipart/form-data; boundary="+boundary},payload:body});
      expect(res.statusCode,res.body).toBe(201);return res.json().media.url as string;
    };
    const foreignLogo=await upload(other,foreign.businessId,"png");
    const itemId=await service(token,scope.businessId,1200);
    const created=await app.inject({method:"POST",url:"/v1/commercial-documents",headers:bearer(token),payload:{...payload(scope,itemId),kind}});
    expect(created.statusCode,created.body).toBe(201);const doc=created.json().document;
    const pdf=async(paper:string)=>app.inject({method:"GET",url:"/v1/commercial-documents/"+doc.id+"/pdf?businessId="+scope.businessId+"&branchId="+scope.branchId+"&paper="+paper,headers:bearer(token)});
    const hasImage=(r:{rawPayload:Buffer})=>/\/Subtype\s*\/Image\b/.test(r.rawPayload.toString("latin1"));
    expect(hasImage(await pdf("A5"))).toBe(false);
    for(const format of ["png","jpeg","webp"] as const){
      await upload(token,scope.businessId,format);
      for(const paper of ["A5","80mm","58mm"]){
        const result=await pdf(paper);expect(result.statusCode,result.body).toBe(200);expect(hasImage(result)).toBe(true);
      }
    }
    // A configured managed image that cannot be read must fail, never issue an unbranded PDF.
    const media=(await pool.query<{storage_name:string}>("SELECT m.storage_name FROM managed_media m JOIN businesses b ON b.logo_url='/v1/media/'||m.id::text WHERE b.id=$1 AND m.business_id=b.id",[scope.businessId])).rows[0]!;
    await rm(join(mediaRoot,media.storage_name));
    const unavailable=await pdf("A5");
    expect(unavailable.statusCode,unavailable.body).toBe(409);
    expect(unavailable.json().error).toBe("DOCUMENT_LOGO_UNAVAILABLE");
    // Even a legacy profile URL pointing at another business's logo cannot embed it.
    await pool.query("UPDATE businesses SET logo_url=$2 WHERE id=$1",[scope.businessId,foreignLogo]);
    expect(hasImage(await pdf("A5"))).toBe(false);
  },30000);

  it("snapshots authoritative catalog prices without stock, sale or cashbook postings",async()=>{
    const token=await owner("quote-one@tradeos.test");
    const scope=await business(token,"Quote Business");
    const itemId=await service(token,scope.businessId,1200);
    const request=payload(scope,itemId);
    const first=await app.inject({method:"POST",url:"/v1/commercial-documents",
      headers:bearer(token),payload:request});
    expect(first.statusCode).toBe(201);
    const doc=first.json<{document:{
      id:string;documentNumber:string;status:string;subtotalMinor:number;totalMinor:number;
      lines:Array<{itemName:string;lineTotalMinor:number}>;
    }}>().document;
    expect(doc.status).toBe("DRAFT");
    expect(doc.documentNumber).toMatch(/^Q-\d{4}-000001$/);
    expect(doc.totalMinor).toBe(3000);
    const pdf=await app.inject({method:"GET",url:"/v1/commercial-documents/"+doc.id+"/pdf?businessId="+scope.businessId+"&branchId="+scope.branchId+"&paper=A5",headers:bearer(token)});
    expect(pdf.statusCode).toBe(200);expect(pdf.headers["content-type"]).toContain("application/pdf");expect(pdf.rawPayload.subarray(0,5).toString()).toBe("%PDF-");
    const wrongBranch=await app.inject({method:"GET",url:"/v1/commercial-documents/"+doc.id+"/pdf?businessId="+scope.businessId+"&branchId="+randomUUID(),headers:bearer(token)});
    expect(wrongBranch.statusCode).toBe(404);
    expect(doc.lines).toMatchObject([{itemName:"Service item",lineTotalMinor:3000}]);
    const retry=await app.inject({method:"POST",url:"/v1/commercial-documents",
      headers:bearer(token),payload:request});
    expect(retry.statusCode).toBe(200);
    expect(retry.json<{idempotentReplay:boolean;document:{id:string}}>().document.id).toBe(doc.id);
    expect(retry.json().idempotentReplay).toBe(true);
    const changed=await app.inject({method:"POST",url:"/v1/commercial-documents",
      headers:bearer(token),payload:{...request,notes:"Changed under same request key"}});
    expect(changed.statusCode).toBe(409);

    const issued=await app.inject({method:"POST",
      url:`/v1/commercial-documents/${doc.id}/issue`,headers:bearer(token),
      payload:{businessId:scope.businessId}});
    expect(issued.statusCode).toBe(200);
    expect(issued.json<{document:{status:string}}>().document.status).toBe("ISSUED");
    const issuedReplay=await app.inject({method:"POST",
      url:`/v1/commercial-documents/${doc.id}/issue`,headers:bearer(token),
      payload:{businessId:scope.businessId}});
    expect(issuedReplay.statusCode).toBe(200);
    const events=await pool.query<{event_type:string}>(
      "SELECT event_type FROM audit_events WHERE business_id=$1 AND entity_id=$2 ORDER BY occurred_at",
      [scope.businessId,doc.id]);
    expect(events.rows.map(e=>e.event_type)).toEqual([
      "COMMERCIAL_DOCUMENT_CREATED","COMMERCIAL_DOCUMENT_ISSUED"
    ]);
    for(const table of ["sales","payments","inventory_movements","cashbook_entries"]) {
      const count=await pool.query<{count:string}>(`SELECT COUNT(*)::text AS count FROM ${table} WHERE business_id=$1`,
        [scope.businessId]);
      expect(Number(count.rows[0]?.count)).toBe(0);
    }
  });

  it.each(["QUOTATION","PROFORMA"] as const)("shares only issued, unexpired %s PDFs without changing accounting",async kind=>{
    const token=await owner("share-"+kind.toLowerCase()+"@tradeos.test");
    const scope=await business(token,"PDF Sharing");
    const item=await service(token,scope.businessId,1200);
    const result=await app.inject({method:"POST",url:"/v1/commercial-documents",headers:bearer(token),
      payload:{...payload(scope,item),kind,expiresAt:new Date(Date.now()+86400_000).toISOString()}});
    expect(result.statusCode).toBe(201);
    const doc=result.json().document;
    const root="/v1/commercial-documents/"+doc.id;
    const query="?businessId="+scope.businessId+"&branchId="+scope.branchId+"&purpose=share";
    const get=async(paper="A5")=>app.inject({method:"GET",url:root+"/pdf"+query+"&paper="+paper,headers:bearer(token)});
    expect((await get()).statusCode).toBe(409);
    expect((await app.inject({method:"POST",url:root+"/issue",headers:bearer(token),payload:{businessId:scope.businessId}})).statusCode).toBe(200);
    for(const paper of ["A5","80mm","58mm"]){
      const response=await get(paper);
      expect(response.statusCode).toBe(200);
      expect(response.rawPayload.subarray(0,5).toString()).toBe("%PDF-");
      expect(response.headers["cache-control"]).toContain("no-store");
      expect(response.headers["content-disposition"]).toContain(kind);
    }
    expect((await get("invalid")).statusCode).toBe(400);
    expect((await app.inject({method:"GET",url:root+"/pdf"+query})).statusCode).toBe(401);
    const foreign=await owner("foreign-share-"+kind.toLowerCase()+"@tradeos.test");
    expect((await app.inject({method:"GET",url:root+"/pdf"+query,headers:bearer(foreign)})).statusCode).toBe(403);
    await pool.query("UPDATE commercial_documents SET expires_at=now()-interval '1 day' WHERE id=$1",[doc.id]);
    expect((await get()).statusCode).toBe(409);
    expect((await app.inject({method:"POST",url:root+"/cancel",headers:bearer(token),payload:{businessId:scope.businessId}})).statusCode).toBe(200);
    expect((await get()).statusCode).toBe(409);
    for(const table of ["sales","payments","inventory_movements","cashbook_entries"]){
      const count=await pool.query<{count:string}>(`SELECT COUNT(*)::text AS count FROM ${table} WHERE business_id=$1`,[scope.businessId]);
      expect(count.rows[0]!.count).toBe("0");
    }
  });

  it("rejects cross-tenant customer/catalog references and hides document detail",async()=>{
    const ownerA=await owner("quote-tenant-a@tradeos.test");
    const ownerB=await owner("quote-tenant-b@tradeos.test");
    const tenantA=await business(ownerA,"Tenant A");
    const tenantB=await business(ownerB,"Tenant B");
    const itemA=await service(ownerA,tenantA.businessId,1000);
    const itemB=await service(ownerB,tenantB.businessId,3000);
    const wrong=await app.inject({method:"POST",url:"/v1/commercial-documents",
      headers:bearer(ownerA),payload:payload(tenantA,itemB)});
    expect(wrong.statusCode).toBe(409);
    const created=await app.inject({method:"POST",url:"/v1/commercial-documents",
      headers:bearer(ownerA),payload:payload(tenantA,itemA)});
    expect(created.statusCode).toBe(201);
    const id=created.json<{document:{id:string}}>().document.id;
    const hidden=await app.inject({method:"GET",
      url:`/v1/commercial-documents/${id}?businessId=${tenantB.businessId}`,
      headers:bearer(ownerB)});
    expect(hidden.statusCode).toBe(404);
    const forbidden=await app.inject({method:"GET",
      url:`/v1/commercial-documents/${id}?businessId=${tenantA.businessId}`,
      headers:bearer(ownerB)});
    expect(forbidden.statusCode).toBe(403);
    const cancelled=await app.inject({method:"POST",
      url:`/v1/commercial-documents/${id}/cancel`,headers:bearer(ownerA),
      payload:{businessId:tenantA.businessId}});
    expect(cancelled.statusCode).toBe(200);
    const issueAfterCancel=await app.inject({method:"POST",
      url:`/v1/commercial-documents/${id}/issue`,headers:bearer(ownerA),
      payload:{businessId:tenantA.businessId}});
    expect(issueAfterCancel.statusCode).toBe(409);
  });

  it.each(["QUOTATION","PROFORMA"] as const)("edits %s drafts atomically, keeps references and rejects stale or issued edits",async kind=>{
    const token=await owner("edit-"+kind.toLowerCase()+"@tradeos.test");
    const scope=await business(token,"Draft editor");
    const item=await service(token,scope.businessId,1200);
    const original=await app.inject({method:"POST",url:"/v1/commercial-documents",
      headers:bearer(token),payload:{...payload(scope,item),kind}});
    expect(original.statusCode).toBe(201);
    const doc=original.json().document;
    const url=`/v1/commercial-documents/${doc.id}`;
    const edit={...payload(scope,item),kind,expectedUpdatedAt:doc.updatedAt,
      customerName:"Corrected customer",notes:"Revised terms",
      lines:[{itemId:item,saleUnitCode:"service",quantity:3}]};
    const updated=await app.inject({method:"PATCH",url,headers:bearer(token),payload:edit});
    expect(updated.statusCode).toBe(200);
    const revised=updated.json().document;
    expect(revised).toMatchObject({id:doc.id,documentNumber:doc.documentNumber,status:"DRAFT",
      customerName:"Corrected customer",notes:"Revised terms",totalMinor:3600});
    expect(revised.lines).toHaveLength(1);
    expect(revised.lines[0].quantity).toBe(3);
    expect(revised.updatedAt).not.toBe(doc.updatedAt);
    const list=await app.inject({method:"GET",url:`/v1/commercial-documents?businessId=${scope.businessId}&branchId=${scope.branchId}`,headers:bearer(token)});
    expect(list.json().documents[0]).toMatchObject({id:doc.id,totalMinor:3600});
    expect((await app.inject({method:"PATCH",url,headers:bearer(token),payload:edit})).statusCode).toBe(409);
    expect((await app.inject({method:"POST",url:url+"/issue",headers:bearer(token),payload:{businessId:scope.businessId}})).statusCode).toBe(200);
    expect((await app.inject({method:"PATCH",url,headers:bearer(token),payload:{...edit,expectedUpdatedAt:revised.updatedAt}})).statusCode).toBe(409);
    const audit=await pool.query("SELECT event_type FROM audit_events WHERE entity_id=$1 AND event_type='COMMERCIAL_DOCUMENT_UPDATED'",[doc.id]);
    expect(audit.rowCount).toBe(1);
  });

  it("distinguishes PROFORMA documents and issues sequential unique references",async()=>{
    const token=await owner("proforma@tradeos.test");
    const scope=await business(token,"Proforma Business");
    const item=await service(token,scope.businessId,1250);
    const first=await app.inject({method:"POST",url:"/v1/commercial-documents",
      headers:bearer(token),payload:{...payload(scope,item),kind:"PROFORMA"}});
    expect(first.statusCode).toBe(201);
    const second=await app.inject({method:"POST",url:"/v1/commercial-documents",
      headers:bearer(token),payload:{...payload(scope,item),kind:"PROFORMA"}});
    expect(second.statusCode).toBe(201);
    expect(first.json().document.documentNumber).toMatch(/^PF-\d{4}-000001$/);
    expect(second.json().document.documentNumber).toMatch(/^PF-\d{4}-000002$/);
  });
});

describe("gated commercial email delivery",()=>{
  const settings={TRADEOS_COMMERCIAL_EMAIL_ENABLED:"true",TRADEOS_DOC_DELIVERY_ENABLED:"true",TRADEOS_DOC_SMTP_VERIFIED:"true",TRADEOS_DOC_SMTP_FROM:"verified@tradeos.test",TRADEOS_DOC_SMTP_HOST:"fake.invalid",TRADEOS_DOC_SMTP_PORT:"587",TRADEOS_DOC_SMTP_USER:"fake",TRADEOS_DOC_SMTP_PASS:"fake"};
  async function withSender(run:()=>Promise<void>){
    const previous=Object.fromEntries(Object.keys(settings).map(k=>[k,process.env[k]]));
    Object.assign(process.env,settings);
    try{await run();}finally{for(const [k,v] of Object.entries(previous)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
  }
  it.each(["QUOTATION","PROFORMA"] as const)("prepares, previews and explicitly authorizes %s, with no blind resend or accounting entry",async kind=>withSender(async()=>{
    const token=await owner("email-"+kind.toLowerCase()+"@tradeos.test");
    const scope=await business(token,"Document Email Shop");
    const item=await service(token,scope.businessId,1200);
    const created=await app.inject({method:"POST",url:"/v1/commercial-documents",headers:bearer(token),payload:{...payload(scope,item),kind,customerEmail:"buyer@example.test"}});
    expect(created.statusCode,created.body).toBe(201);const documentId=created.json().document.id;
    const root="/v1/commercial-documents/"+documentId;
    const path=root+"/email-deliveries";
    const input={...scope,clientRequestId:randomUUID(),recipientEmail:"buyer@example.test"};
    const prepare=()=>app.inject({method:"POST",url:path,headers:bearer(token),payload:input});
    expect((await prepare()).statusCode).toBe(409);
    expect((await app.inject({method:"POST",url:root+"/issue",headers:bearer(token),payload:{businessId:scope.businessId}})).statusCode).toBe(200);
    process.env.TRADEOS_COMMERCIAL_EMAIL_ENABLED="false";
    expect((await prepare()).statusCode).toBe(404);
    process.env.TRADEOS_COMMERCIAL_EMAIL_ENABLED="true";
    const r=await prepare();expect(r.statusCode,r.body).toBe(201);
    const d=r.json().delivery;expect(d.status).toBe("PREPARED");
    await expect(pool.query("UPDATE commercial_document_emails SET status='CANCELLED',sender_email='forged@example.test' WHERE id=$1",[d.id])).rejects.toThrow(/Immutable commercial email authorization/);
    await expect(pool.query("UPDATE commercial_document_emails SET status='QUEUED',sender_email='forged@example.test',authorized_at=now(),authorized_by_staff_id=gen_random_uuid() WHERE id=$1",[d.id])).rejects.toThrow(/outside active business scope/);
    expect((await pool.query("SELECT status FROM commercial_document_emails WHERE id=$1",[d.id])).rows[0]?.status).toBe("PREPARED");
    expect((await prepare()).json().delivery.id).toBe(d.id);
    expect((await app.inject({method:"POST",url:path,headers:bearer(token),payload:{...input,clientRequestId:randomUUID()}})).statusCode).toBe(409);
    const query="?businessId="+scope.businessId+"&branchId="+scope.branchId;
    const pdf=await app.inject({method:"GET",url:path+"/"+d.id+"/pdf"+query,headers:bearer(token)});
    expect(pdf.statusCode,pdf.body).toBe(200);expect(pdf.rawPayload.subarray(0,5).toString()).toBe("%PDF-");
    expect(pdf.headers["cache-control"]).toContain("no-store");
    const foreign=await owner("email-foreign-"+kind.toLowerCase()+"@tradeos.test");
    expect((await app.inject({method:"GET",url:path+"/"+d.id+"/pdf"+query,headers:bearer(foreign)})).statusCode).toBe(403);
    const auth=()=>app.inject({method:"POST",url:path+"/"+d.id+"/authorize",headers:bearer(token),payload:{...scope,recipientEmail:input.recipientEmail,recipientConfirmed:true,consentConfirmed:true,pdfSha256:d.pdfSha256}});
    process.env.TRADEOS_DOC_SMTP_VERIFIED="false";expect((await auth()).statusCode).toBe(503);
    process.env.TRADEOS_DOC_SMTP_VERIFIED="true";
    expect((await app.inject({method:"POST",url:path+"/"+d.id+"/authorize",headers:bearer(token),payload:{...scope,recipientEmail:input.recipientEmail,pdfSha256:d.pdfSha256}})).statusCode).toBe(409);
    expect((await auth()).json().delivery.status).toBe("QUEUED");
    await expect(pool.query("UPDATE commercial_document_emails SET status='SENDING',attempted_at=now(),sender_email='changed@example.test' WHERE id=$1",[d.id])).rejects.toThrow(/Immutable commercial email authorization/);
    await expect(pool.query("UPDATE commercial_document_emails SET status='CANCELLED',attempted_at=now() WHERE id=$1",[d.id])).rejects.toThrow(/Immutable commercial email attempt/);
    expect((await pool.query("SELECT status FROM commercial_document_emails WHERE id=$1",[d.id])).rows[0]?.status).toBe("QUEUED");
    let sends=0;
    expect(await processCommercialEmailOnce(pool,async(job,attachment)=>{sends++;expect(job.recipient_email).toBe(input.recipientEmail);expect(attachment.content.equals(pdf.rawPayload)).toBe(true);return {accepted:true,messageId:"accepted-fake"};})).toBe("ACCEPTED");
    expect(await processCommercialEmailOnce(pool,async()=>{sends++;throw Error("unexpected send");})).toBe("EMPTY");
    expect(sends).toBe(1);
    const list=await app.inject({method:"GET",url:path+query,headers:bearer(token)});
    expect(list.json().deliveries[0]).toMatchObject({status:"ACCEPTED",providerMessageId:"accepted-fake",deliveryConfirmed:false});
    for(const table of ["sales","payments","inventory_movements","cashbook_entries"]){
      const r=await pool.query<{n:string}>(`SELECT count(*)::text AS n FROM ${table} WHERE business_id=$1`,[scope.businessId]);expect(r.rows[0]!.n).toBe("0");
    }
  }),30000);
  it("cancels unsent commercial emails with the source document",async()=>withSender(async()=>{
    const token=await owner("email-cancel@tradeos.test"),scope=await business(token,"Cancelled Email");
    const item=await service(token,scope.businessId,1200);
    const created=await app.inject({method:"POST",url:"/v1/commercial-documents",headers:bearer(token),payload:{...payload(scope,item),customerEmail:"buyer@example.test"}});
    expect(created.statusCode,created.body).toBe(201);const root="/v1/commercial-documents/"+created.json().document.id;
    expect((await app.inject({method:"POST",url:root+"/issue",headers:bearer(token),payload:{businessId:scope.businessId}})).statusCode).toBe(200);
    const wrong=await app.inject({method:"POST",url:root+"/email-deliveries",headers:bearer(token),payload:{...scope,clientRequestId:randomUUID(),recipientEmail:"wrong@example.test"}});
    expect(wrong.statusCode).toBe(409);
    const p=await app.inject({method:"POST",url:root+"/email-deliveries",headers:bearer(token),payload:{...scope,clientRequestId:randomUUID(),recipientEmail:"buyer@example.test"}});
    expect(p.statusCode,p.body).toBe(201);const d=p.json().delivery;
    const auth=await app.inject({method:"POST",url:root+"/email-deliveries/"+d.id+"/authorize",headers:bearer(token),payload:{...scope,recipientEmail:"buyer@example.test",pdfSha256:d.pdfSha256,recipientConfirmed:true,consentConfirmed:true}});
    expect(auth.statusCode,auth.body).toBe(200);
    const cancelled=await app.inject({method:"POST",url:root+"/cancel",headers:bearer(token),payload:{businessId:scope.businessId}});
    expect(cancelled.statusCode,cancelled.body).toBe(200);
    let sends=0;
    expect(await processCommercialEmailOnce(pool,async()=>{sends++;return {accepted:true,messageId:"unexpected"};})).toBe("EMPTY");
    expect(sends).toBe(0);
    const list=await app.inject({method:"GET",url:root+"/email-deliveries?businessId="+scope.businessId+"&branchId="+scope.branchId,headers:bearer(token)});
    expect(list.json().deliveries[0]).toMatchObject({status:"CANCELLED",lastErrorCode:"DOCUMENT_CANCELLED",deliveryConfirmed:false});
  }),30000);
  it("requires review after ambiguous SMTP and never resends",async()=>withSender(async()=>{
    const token=await owner("email-uncertain@tradeos.test"),scope=await business(token,"Uncertain Email");
    const item=await service(token,scope.businessId,1200);
    const created=await app.inject({method:"POST",url:"/v1/commercial-documents",headers:bearer(token),payload:{...payload(scope,item),customerEmail:"buyer@example.test"}});
    expect(created.statusCode,created.body).toBe(201);const root="/v1/commercial-documents/"+created.json().document.id;
    expect((await app.inject({method:"POST",url:root+"/issue",headers:bearer(token),payload:{businessId:scope.businessId}})).statusCode).toBe(200);
    const p=await app.inject({method:"POST",url:root+"/email-deliveries",headers:bearer(token),payload:{...scope,clientRequestId:randomUUID(),recipientEmail:"buyer@example.test"}});
    expect(p.statusCode,p.body).toBe(201);const d=p.json().delivery;
    const auth=await app.inject({method:"POST",url:root+"/email-deliveries/"+d.id+"/authorize",headers:bearer(token),payload:{...scope,recipientEmail:"buyer@example.test",pdfSha256:d.pdfSha256,recipientConfirmed:true,consentConfirmed:true}});
    expect(auth.statusCode,auth.body).toBe(200);
    expect(await processCommercialEmailOnce(pool,async()=>{throw Error("acknowledgement lost");})).toBe("REVIEW_REQUIRED");
    expect(await processCommercialEmailOnce(pool,async()=>{throw Error("must not resend");})).toBe("EMPTY");
    const r=await app.inject({method:"GET",url:root+"/email-deliveries?businessId="+scope.businessId+"&branchId="+scope.branchId,headers:bearer(token)});
    expect(r.json().deliveries[0]).toMatchObject({status:"REVIEW_REQUIRED",deliveryConfirmed:false});
  }),30000);
});

it("recovers only the exact original document request in its authorized branch without mutation",async()=>{
 const token=await owner("desktop-recover@tradeos.test"),scope=await business(token,"Desktop recovery"),itemId=await service(token,scope.businessId,1000),body=payload(scope,itemId);
 const lookup="/v1/commercial-documents/by-request/"+body.clientRequestId+"?"+new URLSearchParams(scope);
 const get=async()=>app.inject({method:"GET",url:lookup,headers:bearer(token)});
 const empty=await get();expect(empty.statusCode,empty.body).toBe(200);expect(empty.json()).toMatchObject({...scope,clientRequestId:body.clientRequestId,document:null});
 const created=await app.inject({method:"POST",url:"/v1/commercial-documents",headers:bearer(token),payload:body});expect(created.statusCode).toBe(201);
 const recovered=await get();expect(recovered.statusCode,recovered.body).toBe(200);expect(recovered.headers["cache-control"]).toContain("no-store");expect(recovered.json().document.id).toBe(created.json().document.id);
 expect((await app.inject({method:"GET",url:lookup})).statusCode).toBe(401);
 const foreign=await owner("desktop-foreign-recover@tradeos.test");expect((await app.inject({method:"GET",url:lookup,headers:bearer(foreign)})).statusCode).toBe(403);
 expect((await app.inject({method:"GET",url:lookup.replace(scope.branchId,randomUUID()),headers:bearer(token)})).statusCode).toBe(404);
 expect((await pool.query("SELECT count(*)::int AS n FROM commercial_documents WHERE business_id=$1",[scope.businessId])).rows[0].n).toBe(1);
});
