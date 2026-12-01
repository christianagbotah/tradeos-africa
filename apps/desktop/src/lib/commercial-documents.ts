export type DocumentKind="QUOTATION"|"PROFORMA";
export type DocumentStatus="DRAFT"|"ISSUED"|"CANCELLED";
export type DocumentScope={businessId:string;branchId:string;currencyCode:string};
export type DocumentSummary=DocumentScope&{id:string;documentNumber:string;kind:DocumentKind;status:DocumentStatus;customerId:string|null;customerName:string;customerPhone:string|null;customerEmail:string|null;notes:string;subtotalMinor:number;taxMinor:number;totalMinor:number;expiresAt:string|null;issuedAt:string|null;createdAt:string;updatedAt:string};
export type DocumentLine={id:string;itemId:string;itemName:string;saleUnitCode:string;quantity:number;unitNetMinor:number;lineNetMinor:number;lineTaxMinor:number;lineTotalMinor:number};
export type CommercialDocument=DocumentSummary&{companyLogoUrl:string|null;lines:DocumentLine[]};
export const canReadDocuments=(role:string)=>["OWNER","ADMIN","MANAGER","CASHIER","SALES","ACCOUNTANT","INVENTORY","STAFF","VIEWER"].includes(role);
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
export const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const text=(v:unknown):v is string=>typeof v==="string";
const date=(v:unknown)=>text(v)&&Number.isFinite(Date.parse(v));
const nullableDate=(v:unknown)=>v===null||date(v);
const minor=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;
const nullableText=(v:unknown)=>v===null||text(v);
function summary(v:unknown,scope:DocumentScope):DocumentSummary{
 if(!object(v)||!uuid(v.id)||v.businessId!==scope.businessId||v.branchId!==scope.branchId||v.currencyCode!==scope.currencyCode||!text(v.documentNumber)||!v.documentNumber.trim()||!["QUOTATION","PROFORMA"].includes(String(v.kind))||!["DRAFT","ISSUED","CANCELLED"].includes(String(v.status))||!(v.customerId===null||uuid(v.customerId))||!text(v.customerName)||!nullableText(v.customerPhone)||!nullableText(v.customerEmail)||!text(v.notes)||!minor(v.subtotalMinor)||!minor(v.taxMinor)||!minor(v.totalMinor)||BigInt(v.subtotalMinor)+BigInt(v.taxMinor)!==BigInt(v.totalMinor)||!nullableDate(v.expiresAt)||!nullableDate(v.issuedAt)||!date(v.createdAt)||!date(v.updatedAt))throw Error("Unverified document scope or amount.");
 return {id:v.id,businessId:scope.businessId,branchId:scope.branchId,currencyCode:scope.currencyCode,documentNumber:v.documentNumber,kind:v.kind as DocumentKind,status:v.status as DocumentStatus,customerId:v.customerId,customerName:v.customerName,customerPhone:v.customerPhone as string|null,customerEmail:v.customerEmail as string|null,notes:v.notes,subtotalMinor:v.subtotalMinor,taxMinor:v.taxMinor,totalMinor:v.totalMinor,expiresAt:v.expiresAt as string|null,issuedAt:v.issuedAt as string|null,createdAt:v.createdAt as string,updatedAt:v.updatedAt as string};
}
export function parseDocumentDirectory(raw:unknown,scope:DocumentScope):DocumentSummary[]{
 if(!object(raw)||!Array.isArray(raw.documents)||raw.documents.length>100)throw Error("Invalid document directory.");
 const rows=raw.documents.map(v=>summary(v,scope));if(new Set(rows.map(r=>r.id)).size!==rows.length)throw Error("Duplicate document references.");
 return rows;
}
export function parseCommercialDocument(raw:unknown,scope:DocumentScope,id?:string):CommercialDocument{
 if(!object(raw)||!object(raw.document))throw Error("Invalid document.");
 const v=raw.document,d=summary(v,scope);
 if(id&&d.id!==id)throw Error("Document reference mismatch.");
 if(!Array.isArray(v.lines)||!v.lines.length||v.lines.length>50)throw Error("Invalid document lines.");
 const lines=v.lines.map((l:unknown):DocumentLine=>{
  if(!object(l)||!uuid(l.id)||!uuid(l.itemId)||!text(l.itemName)||!text(l.saleUnitCode)||!text(l.itemName)||typeof l.quantity!=="number"||!Number.isFinite(l.quantity)||l.quantity<=0||!minor(l.unitNetMinor)||!minor(l.lineNetMinor)||!minor(l.lineTaxMinor)||!minor(l.lineTotalMinor)||BigInt(l.lineNetMinor)+BigInt(l.lineTaxMinor)!==BigInt(l.lineTotalMinor))throw Error("Invalid document line.");
  return {id:l.id,itemId:l.itemId,itemName:l.itemName,saleUnitCode:l.saleUnitCode,quantity:l.quantity,unitNetMinor:l.unitNetMinor,lineNetMinor:l.lineNetMinor,lineTaxMinor:l.lineTaxMinor,lineTotalMinor:l.lineTotalMinor};
 });
 if(new Set(lines.map(l=>l.id)).size!==lines.length||lines.reduce((n,l)=>n+BigInt(l.lineNetMinor),0n)!==BigInt(d.subtotalMinor)||lines.reduce((n,l)=>n+BigInt(l.lineTaxMinor),0n)!==BigInt(d.taxMinor))throw Error("Document totals do not reconcile.");
 const logo=typeof v.companyLogoUrl==="string"&&v.companyLogoUrl.startsWith("/v1/media/")&&uuid(v.companyLogoUrl.slice(10))?v.companyLogoUrl:null;
 return {...d,companyLogoUrl:logo,lines};
}
export function documentShareable(d:DocumentSummary,now=Date.now()):boolean{return d.status==="ISSUED"&&(d.expiresAt===null||Date.parse(d.expiresAt)>now);}

export const canWriteDocuments=(role:string)=>["OWNER","ADMIN","MANAGER","CASHIER","SALES"].includes(role);
export const canCancelDocuments=(role:string)=>["OWNER","ADMIN","MANAGER"].includes(role);
export type DocumentDraft={requestId:string;kind:DocumentKind;customerName:string;customerPhone:string;customerEmail:string;notes:string;expiry:string;lines:{itemId:string;saleUnitCode:string;quantity:string}[]};
export type DocumentCreateInput={businessId:string;branchId:string;clientRequestId:string;kind:DocumentKind;customerName:string;customerPhone:string;customerEmail:string;notes:string;expiresAt?:string;lines:{itemId:string;saleUnitCode:string;quantity:number}[]};
export type DocumentCatalogItem={id:string;businessId:string;name:string;sku:string|null;active:boolean;units:{code:string;label:string;canSell:boolean;defaultSalePriceMinor:number|null}[]};
export function buildDocumentCreate(d:DocumentDraft,scope:DocumentScope,catalog:readonly DocumentCatalogItem[],now=Date.now()):DocumentCreateInput{
 if(!uuid(d.requestId)||!["QUOTATION","PROFORMA"].includes(d.kind)||!d.customerName.trim()||d.customerName.trim().length>180||d.customerPhone.trim().length>40||d.customerEmail.trim().length>180||d.notes.trim().length>2000)throw Error("Check the customer name, contact details and notes.");
 if(d.lines.length<1||d.lines.length>50)throw Error("Add between 1 and 50 line items.");
 const lines=d.lines.map(l=>{
  const quantity=Number(l.quantity),item=catalog.find(i=>i.id===l.itemId&&i.businessId===scope.businessId&&i.active);
  if(!item?.units.some(u=>u.code===l.saleUnitCode&&u.canSell&&minor(u.defaultSalePriceMinor)))throw Error("Select a current, priced sale unit.");
  if(!/^\d+(?:\.\d{1,8})?$/.test(l.quantity.trim())||!Number.isFinite(quantity)||quantity<=0||quantity>1e6||Math.abs(quantity*1e8-Math.round(quantity*1e8))>0.001)throw Error("Enter a positive quantity with up to eight decimal places.");
  return {itemId:l.itemId,saleUnitCode:l.saleUnitCode,quantity};
 });
 const expiry=d.expiry.trim();
 if(expiry&&(!/^\d{4}-\d{2}-\d{2}$/.test(expiry)||!Number.isFinite(Date.parse(expiry))||new Date(expiry).toISOString().slice(0,10)!==expiry||Date.parse(expiry)<=now||Date.parse(expiry)>now+366*86400000))throw Error("Choose a future expiry date within 366 days (UTC midnight).");
 return {businessId:scope.businessId,branchId:scope.branchId,clientRequestId:d.requestId,kind:d.kind,customerName:d.customerName.trim(),customerPhone:d.customerPhone.trim(),customerEmail:d.customerEmail.trim(),notes:d.notes.trim(),...(expiry?{expiresAt:new Date(expiry).toISOString()}:{}),lines};
}
export type DocumentRequestMarker={requestId:string;kind:DocumentKind;userId:string;fingerprint:string};
export function parseDocumentRequestMarker(raw:string):DocumentRequestMarker{
 let v:unknown;try{v=JSON.parse(raw);}catch{throw Error("Document request evidence is unreadable. Preserve it for recovery.");}
 if(!object(v)||!uuid(v.requestId)||!uuid(v.userId)||!["QUOTATION","PROFORMA"].includes(String(v.kind))||typeof v.fingerprint!=="string"||!/^[0-9a-f]{64}$/.test(v.fingerprint))throw Error("Document request evidence is invalid. Preserve it for recovery.");
 return {requestId:v.requestId,kind:v.kind as DocumentKind,userId:v.userId,fingerprint:v.fingerprint};
}
export async function documentInputFingerprint(input:DocumentCreateInput):Promise<string>{
 const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(input)));
 return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,"0")).join("");
}
export function parseDocumentRequestEvidence(raw:unknown,scope:DocumentScope,requestId:string):CommercialDocument|null{
 if(!object(raw)||raw.businessId!==scope.businessId||raw.branchId!==scope.branchId||raw.clientRequestId!==requestId||!Object.hasOwn(raw,"document"))throw Error("Original document request could not be verified.");
 return raw.document===null?null:parseCommercialDocument({document:raw.document},scope);
}
