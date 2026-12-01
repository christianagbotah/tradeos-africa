import type {PostedSaleSummary,PostedSaleDetail} from "./desktop-api-client.js";
import {getCurrencyMeta} from "@tradeos/contracts";
const ROLES=new Set(["OWNER","ADMIN","MANAGER","CASHIER","SALES","INVENTORY","ACCOUNTANT","STAFF","VIEWER"]);
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const amount=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const text=(v:unknown):v is string=>typeof v==="string"&&v.length>0;
const nullableText=(v:unknown)=>v===null||typeof v==="string";
const date=(v:unknown)=>typeof v==="string"&&Number.isFinite(Date.parse(v));
function common(v:unknown):v is Record<string,unknown>{
 return record(v)&&uuid(v.id)&&text(v.status)&&typeof v.currencyCode==="string"&&!!getCurrencyMeta(v.currencyCode)&&amount(v.totalMinor)&&date(v.createdAt)&&(v.completedAt===null||date(v.completedAt))&&nullableText(v.cashierName)&&(v.customer===null||(record(v.customer)&&nullableText(v.customer.name)&&nullableText(v.customer.phone)))&&Array.isArray(v.payments)&&v.payments.every(p=>record(p)&&text(p.method)&&text(p.status)&&amount(p.amountMinor));
}
export function canReadPostedSales(role:string){return ROLES.has(role);}
export function validPostedSales(value:unknown):value is {sales:PostedSaleSummary[]}{
 if(!record(value)||!Array.isArray(value.sales)||value.sales.length>100)return false;
 const seen=new Set<unknown>();
 return value.sales.every(v=>{
  if(!common(v)||seen.has(v.id)||![v.refundTotalMinor,v.refundSettledMinor,v.refundPendingMinor,v.refundFailedMinor].every(amount))return false;
  seen.add(v.id);return true;
 });
}
export function validPostedSale(value:unknown,businessId:string,branchId:string,id:string):value is {sale:PostedSaleDetail}{
 if(!record(value)||!common(value.sale))return false;
 const v=value.sale;
 if(v.id!==id||v.businessId!==businessId||v.branchId!==branchId)return false;
 if(v.customer!==null&&(!record(v.customer)||!uuid(v.customer.id)))return false;
 return Array.isArray(v.lines)&&v.lines.every(l=>record(l)&&uuid(l.id)&&text(l.itemName)&&text(l.saleUnitCode)&&typeof l.quantity==="number"&&Number.isFinite(l.quantity)&&l.quantity>0&&typeof l.quantityReturned==="number"&&Number.isFinite(l.quantityReturned)&&l.quantityReturned>=0&&amount(l.unitNetMinor)&&amount(l.lineTotalMinor))&&Array.isArray(v.payments)&&v.payments.every(p=>record(p)&&uuid(p.id)&&amount(p.refundedMinor));
}
export function postedReceiptAvailable(sale:PostedSaleDetail){
 return ["COMPLETED","PARTIALLY_REFUNDED","REFUNDED"].includes(sale.status)&&sale.completedAt!==null&&sale.lines.length>0&&!sale.payments.some(p=>p.status==="PENDING");
}
export function postedSaleDate(value:string,timezone:string){
 const d=new Date(value);if(!Number.isFinite(d.getTime()))return "Date unavailable";
 try{return new Intl.DateTimeFormat("en-GB",{dateStyle:"medium",timeStyle:"short",timeZone:timezone}).format(d);}catch{return d.toISOString();}
}
