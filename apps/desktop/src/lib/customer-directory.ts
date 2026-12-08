import {parseMoneyInput} from "@tradeos/contracts";
export type CustomerRecord={
 id:string;name:string;phone:string|null;email:string|null;active:boolean;
 balanceMinor:number;creditEnabled:boolean;creditLimitMinor:number|null;availableCreditMinor:number|null;
 creditTermsDays:number;createdAt:string;updatedAt:string;
};
export type CustomerDetail={
 customer:CustomerRecord;
 obligations:{id:string;saleId:string;originalMinor:number;openMinor:number;issuedAt:string;dueAt:string}[];
 ledger:{id:string;branchId:string;currencyCode:string;entryType:string;balanceDeltaMinor:number;sourceType:string;sourceId:string;actorName:string|null;occurredAt:string}[];
};
export type CustomerContact={name:string;phone:string|null;email:string|null};
export type CustomerActor={userId:string;businessId:string;role:string;staffId:string|null};
export const canReadDesktopCustomers=(role:string)=>["OWNER","ADMIN","MANAGER","CASHIER","SALES","INVENTORY","ACCOUNTANT","STAFF","VIEWER"].includes(role);
export const canEditDesktopCustomers=(role:string)=>["OWNER","ADMIN","MANAGER","CASHIER","SALES","ACCOUNTANT"].includes(role);
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const safe=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v);
const nonnegative=(v:unknown):v is number=>safe(v)&&v>=0;
const text=(v:unknown):v is string=>typeof v==="string"&&!!v.trim();
const nullableText=(v:unknown)=>v===null||typeof v==="string";
const date=(v:unknown)=>typeof v==="string"&&Number.isFinite(Date.parse(v));
export function validCustomerRecord(v:unknown):v is CustomerRecord{
 return object(v)&&uuid(v.id)&&text(v.name)&&nullableText(v.phone)&&nullableText(v.email)&&typeof v.active==="boolean"&&safe(v.balanceMinor)&&typeof v.creditEnabled==="boolean"&&(v.creditLimitMinor===null||nonnegative(v.creditLimitMinor))&&(v.availableCreditMinor===null||nonnegative(v.availableCreditMinor))&&v.creditEnabled===(v.creditLimitMinor!==null)&&nonnegative(v.creditTermsDays)&&date(v.createdAt)&&date(v.updatedAt);
}
export function verifiedCustomerDirectory(raw:unknown):raw is {customers:CustomerRecord[]}{
 if(!object(raw)||!Array.isArray(raw.customers)||raw.customers.length>200)return false;
 const seen=new Set<string>();
 return raw.customers.every(c=>{if(!validCustomerRecord(c)||seen.has(c.id))return false;seen.add(c.id);return true;});
}
export function verifiedCustomerDetail(raw:unknown,id:string,currency:string):raw is CustomerDetail{
 if(!object(raw)||!validCustomerRecord(raw.customer)||raw.customer.id!==id||!Array.isArray(raw.obligations)||!Array.isArray(raw.ledger)||raw.ledger.length>100)return false;
 return raw.obligations.every(o=>object(o)&&uuid(o.id)&&uuid(o.saleId)&&nonnegative(o.originalMinor)&&nonnegative(o.openMinor)&&o.openMinor<=o.originalMinor&&date(o.issuedAt)&&date(o.dueAt))&&raw.ledger.every(l=>object(l)&&uuid(l.id)&&uuid(l.branchId)&&l.currencyCode===currency&&text(l.entryType)&&safe(l.balanceDeltaMinor)&&text(l.sourceType)&&text(l.sourceId)&&nullableText(l.actorName)&&date(l.occurredAt));
}
export function normalizeDesktopContact(input:{name:string;phone:string;email:string}):CustomerContact{
 const name=input.name.trim(),phone=input.phone.trim(),email=input.email.trim().toLowerCase();
 if(!name||name.length>160)throw Error("Enter a name of up to 160 characters.");
 if(phone.length>40)throw Error("Phone must be at most 40 characters.");
 if(email.length>254||(email&&!email.includes("@")))throw Error("Enter a valid email address.");
 return {name,phone:phone||null,email:email||null};
}

export const canControlDesktopCredit=(role:string)=>["OWNER","ADMIN","MANAGER","ACCOUNTANT"].includes(role);
export function normalizeCreditControl(input:{enabled:boolean;limit:string;terms:string},currency:string){
 if(!input.enabled)return {creditLimitMinor:null,creditTermsDays:0};
 const normalized=input.limit.trim();
 if(!/^\d+(?:\.\d+)?$/.test(normalized))throw Error("Enter a valid non-negative credit limit.");
 const minor=parseMoneyInput(normalized,currency);
 if(minor===null||minor<0)throw Error("Enter a valid credit limit in the business currency.");
 const terms=input.terms.trim();
 if(!/^\d+$/.test(terms)||!Number.isSafeInteger(Number(terms))||Number(terms)>3650)throw Error("Credit terms must be 0–3650 whole days.");
 return {creditLimitMinor:minor,creditTermsDays:Number(terms)};
}

export type ReceivingAccount={id:string;businessId:string;branchId:string|null;name:string;method:string;currencyCode:string;active:boolean};
export type CustomerReceiptInput={customerId:string;amountMinor:number;method:string;moneyAccountId:string};
export const canRecordDesktopReceipt=(role:string)=>["OWNER","ADMIN","MANAGER","CASHIER","ACCOUNTANT"].includes(role);
export function receiptAmount(value:string,currency:string):number{
 const normalized=value.trim();
 const minor=/^\d+(?:\.\d+)?$/.test(normalized)?parseMoneyInput(normalized,currency):null;
 if(minor===null||!Number.isSafeInteger(minor)||minor<=0)throw Error("Enter a positive amount in the business currency.");
 return minor;
}
export function eligibleReceivingAccounts(raw:unknown,businessId:string,branchId:string,currency:string):ReceivingAccount[]{
 if(!object(raw)||!Array.isArray(raw.accounts))throw Error("Receiving accounts could not be verified.");
 return raw.accounts.filter((a):a is ReceivingAccount=>object(a)&&uuid(a.id)&&a.businessId===businessId&&(a.branchId===null||a.branchId===branchId)&&text(a.name)&&typeof a.method==="string"&&["CASH","MOMO","BANK","CARD","OTHER"].includes(a.method)&&a.currencyCode===currency&&a.active===true);
}
