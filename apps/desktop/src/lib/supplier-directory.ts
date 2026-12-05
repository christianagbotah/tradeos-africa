import {uuid} from "./commercial-documents.js";
export type SupplierContact={id:string;name:string;phone:string|null;email:string|null;address:string|null;active:boolean;paymentTermsDays:number;createdAt:string;updatedAt:string};
export type SupplierObligation={id:string;purchaseId:string;branchId:string;currencyCode:string;originalMinor:number;openMinor:number;issuedAt:string;dueAt:string};
export type SupplierLedgerEntry={id:string;branchId:string;currencyCode:string;balanceDeltaMinor:number;method:string;sourceType:string;occurredAt:string};
export type SupplierCurrencyTotal={currencyCode:string;balanceMinor:number;ledgerCount:number;openMinor:number;obligationCount:number};
export type SupplierDetail={supplier:SupplierContact;currencyTotals:SupplierCurrencyTotal[];obligations:SupplierObligation[];ledger:SupplierLedgerEntry[]};
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const text=(v:unknown):v is string=>typeof v==="string";
const nullable=(v:unknown):v is string|null=>v===null||text(v);
const safe=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v);
const minor=(v:unknown):v is number=>safe(v)&&v>=0;
const date=(v:unknown):v is string=>text(v)&&Number.isFinite(Date.parse(v));
const currency=(v:unknown):v is string=>text(v)&&/^[A-Z]{3}$/.test(v);
const unique=(rows:{id:string}[])=>new Set(rows.map(r=>r.id)).size===rows.length;
const sum=(values:number[])=>values.reduce((n,x)=>n+BigInt(x),0n);
function contact(v:unknown):SupplierContact{
 if(!object(v)||!uuid(v.id)||!text(v.name)||!v.name.trim()||!nullable(v.phone)||!nullable(v.email)||!nullable(v.address)||typeof v.active!=="boolean"||!minor(v.paymentTermsDays)||v.paymentTermsDays>3650||!date(v.createdAt)||!date(v.updatedAt))throw Error("Supplier record could not be verified.");
 return {id:v.id,name:v.name,phone:v.phone,email:v.email,address:v.address,active:v.active,paymentTermsDays:v.paymentTermsDays,createdAt:v.createdAt,updatedAt:v.updatedAt};
}
export function parseSupplierDirectory(raw:unknown,businessId:string):SupplierContact[]{
 if(!object(raw)||raw.businessId!==businessId||!Array.isArray(raw.suppliers)||raw.suppliers.length>200)throw Error("Supplier directory scope could not be verified.");
 const rows=raw.suppliers.map(contact);if(!unique(rows))throw Error("Duplicate supplier references.");return rows;
}
export function parseSupplierDetail(raw:unknown,businessId:string,id:string):SupplierDetail{
 if(!object(raw)||raw.businessId!==businessId||!Array.isArray(raw.currencyTotals)||!Array.isArray(raw.obligations)||!Array.isArray(raw.ledger)||raw.ledger.length>200)throw Error("Supplier evidence scope could not be verified.");
 const supplier=contact(raw.supplier);if(supplier.id!==id)throw Error("Supplier reference mismatch.");
 const currencyTotals=raw.currencyTotals.map((v:unknown):SupplierCurrencyTotal=>{
  if(!object(v)||!currency(v.currencyCode)||!safe(v.balanceMinor)||!minor(v.ledgerCount)||!minor(v.openMinor)||!minor(v.obligationCount))throw Error("Supplier currency totals invalid.");
  return {currencyCode:v.currencyCode,balanceMinor:v.balanceMinor,ledgerCount:v.ledgerCount,openMinor:v.openMinor,obligationCount:v.obligationCount};
 });
 const obligations=raw.obligations.map((v:unknown):SupplierObligation=>{
  if(!object(v)||!uuid(v.id)||!uuid(v.purchaseId)||!uuid(v.branchId)||!currency(v.currencyCode)||!minor(v.originalMinor)||v.originalMinor===0||!minor(v.openMinor)||v.openMinor>v.originalMinor||!date(v.issuedAt)||!date(v.dueAt)||Date.parse(v.dueAt)<Date.parse(v.issuedAt))throw Error("Supplier obligation invalid.");
  return {id:v.id,purchaseId:v.purchaseId,branchId:v.branchId,currencyCode:v.currencyCode,originalMinor:v.originalMinor,openMinor:v.openMinor,issuedAt:v.issuedAt,dueAt:v.dueAt};
 });
 const ledger=raw.ledger.map((v:unknown):SupplierLedgerEntry=>{
  if(!object(v)||!uuid(v.id)||!uuid(v.branchId)||!currency(v.currencyCode)||!safe(v.balanceDeltaMinor)||v.balanceDeltaMinor===0||!text(v.method)||!text(v.sourceType)||!date(v.occurredAt))throw Error("Supplier ledger invalid.");
  return {id:v.id,branchId:v.branchId,currencyCode:v.currencyCode,balanceDeltaMinor:v.balanceDeltaMinor,method:v.method,sourceType:v.sourceType,occurredAt:v.occurredAt};
 });
 const codes=new Set(currencyTotals.map(t=>t.currencyCode));
 if(codes.size!==currencyTotals.length||!unique(obligations)||!unique(ledger)||[...ledger,...obligations].some(x=>!codes.has(x.currencyCode))||sum(currencyTotals.map(t=>t.ledgerCount))<BigInt(ledger.length)||BigInt(ledger.length)!==(sum(currencyTotals.map(t=>t.ledgerCount))>200n?200n:sum(currencyTotals.map(t=>t.ledgerCount))))throw Error("Supplier history counts inconsistent.");
 for(const t of currencyTotals){
  const o=obligations.filter(x=>x.currencyCode===t.currencyCode),l=ledger.filter(x=>x.currencyCode===t.currencyCode);
  if(o.length!==t.obligationCount||sum(o.map(x=>x.openMinor))!==BigInt(t.openMinor)||l.length>t.ledgerCount||(l.length===t.ledgerCount&&sum(l.map(x=>x.balanceDeltaMinor))!==BigInt(t.balanceMinor)))throw Error("Supplier totals do not reconcile.");
 }
 return {supplier,currencyTotals,obligations,ledger};
}

export const canManageSupplierContact=(role:string)=>["OWNER","ADMIN","MANAGER","INVENTORY","ACCOUNTANT"].includes(role);
export const canManageSupplierTerms=(role:string)=>["OWNER","ADMIN","MANAGER","ACCOUNTANT"].includes(role);
export type SupplierForm={name:string;phone:string;email:string;address:string;terms:string;active:boolean;revision?:{id:string;expectedUpdatedAt:string}};
export type SupplierContactInput={name:string;phone:string|null;email:string|null;address:string|null;paymentTermsDays?:number;active?:boolean};
export function supplierForm(current?:SupplierContact):SupplierForm{
 return {name:current?.name??"",phone:current?.phone??"",email:current?.email??"",address:current?.address??"",terms:String(current?.paymentTermsDays??0),active:current?.active??true,...(current?{revision:{id:current.id,expectedUpdatedAt:current.updatedAt}}:{})};
}
export function normalizeSupplierForm(d:SupplierForm,role:string):SupplierContactInput{
 if(!canManageSupplierContact(role))throw Error("Supplier editing is unavailable for this role.");
 const name=d.name.trim(),phone=d.phone.trim(),email=d.email.trim().toLowerCase(),address=d.address.trim();
 if(!name||name.length>180||phone.length>40||email.length>254||address.length>500||(email&&!email.includes("@")))throw Error("Check supplier name and contact details.");
 const terms=d.terms.trim();
 if(canManageSupplierTerms(role)&&(!/^\d+$/.test(terms)||terms.length>4||Number(terms)>3650))throw Error("Payment terms must be 0–3650 whole days.");
 if(d.revision&&(!uuid(d.revision.id)||!date(d.revision.expectedUpdatedAt)))throw Error("Reload the supplier before revising it.");
 return {name,phone:phone||null,email:email||null,address:address||null,...(canManageSupplierTerms(role)?{paymentTermsDays:Number(terms)}:{}),...(d.revision?{active:d.active}:{})};
}
export function parseSupplierSaved(raw:unknown,businessId:string,input:SupplierContactInput,id?:string):SupplierContact{
 if(!object(raw)||raw.businessId!==businessId)throw Error("Supplier save scope could not be verified.");
 const row=contact(raw.supplier);
 if((id&&row.id!==id)||row.name!==input.name||row.phone!==input.phone||row.email!==input.email||row.address!==input.address||(input.paymentTermsDays!==undefined&&row.paymentTermsDays!==input.paymentTermsDays)||(input.active!==undefined&&row.active!==input.active))throw Error("Supplier save result did not match the reviewed contact.");
 return row;
}
