import {uuid,type DocumentScope} from "./commercial-documents.js";
export type OrderStatus="DRAFT"|"ISSUED"|"CANCELLED";
export type OrderSummary=DocumentScope&{id:string;supplierId:string;orderNumber:string;supplierName:string;supplierPhone:string|null;supplierEmail:string|null;supplierAddress:string|null;businessName:string;branchName:string;status:OrderStatus;notes:string;expectedDeliveryDate:string|null;subtotalMinor:number;taxMinor:number;totalMinor:number;issuedAt:string|null;cancelledAt:string|null;createdAt:string;updatedAt:string};
export type OrderLine={id:string;itemId:string;itemName:string;itemSku:string|null;purchaseUnitCode:string;purchaseUnitLabel:string;quantity:number;receivedQuantity:number;remainingQuantity:number;unitCostMinor:number;lineNetMinor:number;lineTaxMinor:number;lineTotalMinor:number;receivedCostMinor:number;priceVarianceMinor:number};
export type OrderReceipt={id:string;receivedAt:string;totalMinor:number;supplierReference:string|null;settlementMethod:string};
export type PurchaseOrder=OrderSummary&{lines:OrderLine[];fulfillmentStatus:"NOT_RECEIVED"|"PARTIAL"|"RECEIVED";canReceive:boolean;receivedTotalMinor:number;priceVarianceMinor:number;receiptCount:number;receipts:OrderReceipt[]};
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const text=(v:unknown):v is string=>typeof v==="string";
const nullableText=(v:unknown):v is string|null=>v===null||text(v);
const date=(v:unknown):v is string=>text(v)&&Number.isFinite(Date.parse(v));
const nullableDate=(v:unknown):v is string|null=>v===null||date(v);
const day=(v:unknown):v is string|null=>v===null||(date(v)&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&new Date(v).toISOString().slice(0,10)===v);
const signed=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v);
const minor=(v:unknown):v is number=>signed(v)&&v>=0;
const quantity=(v:unknown):v is number=>typeof v==="number"&&Number.isFinite(v)&&v>=0&&v<=1e6&&Math.abs(v*1e8-Math.round(v*1e8))<=0.001;
const units=(v:number)=>BigInt(Math.round(v*1e8));
const sum=(v:number[])=>v.reduce((n,x)=>n+BigInt(x),0n);
export const canReadPurchaseOrders=(role:string)=>["OWNER","ADMIN","MANAGER","ACCOUNTANT","INVENTORY","CASHIER","SALES","STAFF","VIEWER"].includes(role);
function summary(raw:unknown,scope:DocumentScope):OrderSummary{
 if(!object(raw)||!uuid(raw.id)||!uuid(raw.supplierId)||raw.businessId!==scope.businessId||raw.branchId!==scope.branchId||raw.currencyCode!==scope.currencyCode||!text(raw.orderNumber)||!raw.orderNumber.trim()||!text(raw.supplierName)||!nullableText(raw.supplierPhone)||!nullableText(raw.supplierEmail)||!nullableText(raw.supplierAddress)||!text(raw.businessName)||!text(raw.branchName)||!["DRAFT","ISSUED","CANCELLED"].includes(String(raw.status))||!text(raw.notes)||!day(raw.expectedDeliveryDate)||!minor(raw.subtotalMinor)||!minor(raw.taxMinor)||!minor(raw.totalMinor)||sum([raw.subtotalMinor,raw.taxMinor])!==BigInt(raw.totalMinor)||!nullableDate(raw.issuedAt)||!nullableDate(raw.cancelledAt)||!date(raw.createdAt)||!date(raw.updatedAt))throw Error("Purchase order scope, amount or status could not be verified.");
 return {...scope,id:raw.id,supplierId:raw.supplierId,orderNumber:raw.orderNumber,supplierName:raw.supplierName,supplierPhone:raw.supplierPhone,supplierEmail:raw.supplierEmail,supplierAddress:raw.supplierAddress,businessName:raw.businessName,branchName:raw.branchName,status:raw.status as OrderStatus,notes:raw.notes,expectedDeliveryDate:raw.expectedDeliveryDate,subtotalMinor:raw.subtotalMinor,taxMinor:raw.taxMinor,totalMinor:raw.totalMinor,issuedAt:raw.issuedAt,cancelledAt:raw.cancelledAt,createdAt:raw.createdAt,updatedAt:raw.updatedAt};
}
export function parsePurchaseOrders(raw:unknown,scope:DocumentScope):OrderSummary[]{
 if(!object(raw)||!Array.isArray(raw.orders)||raw.orders.length>100)throw Error("Purchase order directory could not be verified.");
 const rows=raw.orders.map(v=>summary(v,scope));
 if(new Set(rows.map(x=>x.id)).size!==rows.length)throw Error("Duplicate purchase order references.");
 return rows;
}
export function parsePurchaseOrder(raw:unknown,scope:DocumentScope,id:string):PurchaseOrder{
 if(!object(raw)||!object(raw.order))throw Error("Purchase order detail could not be verified.");
 const v=raw.order,order=summary(v,scope);
 if(order.id!==id||!Array.isArray(v.lines)||!v.lines.length||v.lines.length>50||!Array.isArray(v.receipts)||v.receipts.length>100||!minor(v.receiptCount)||!minor(v.receivedTotalMinor)||!signed(v.priceVarianceMinor))throw Error("Incomplete or invalid purchase order evidence.");
 const lines=v.lines.map((x:unknown):OrderLine=>{
  if(!object(x)||!uuid(x.id)||!uuid(x.itemId)||!text(x.itemName)||!nullableText(x.itemSku)||!text(x.purchaseUnitCode)||!x.purchaseUnitCode||!text(x.purchaseUnitLabel)||!quantity(x.quantity)||x.quantity<=0||!quantity(x.receivedQuantity)||!quantity(x.remainingQuantity)||units(x.receivedQuantity)+units(x.remainingQuantity)!==units(x.quantity)||!minor(x.unitCostMinor)||!minor(x.lineNetMinor)||!minor(x.lineTaxMinor)||!minor(x.lineTotalMinor)||sum([x.lineNetMinor,x.lineTaxMinor])!==BigInt(x.lineTotalMinor)||!minor(x.receivedCostMinor)||!signed(x.priceVarianceMinor))throw Error("Purchase order line amounts or quantities do not reconcile.");
  return {id:x.id,itemId:x.itemId,itemName:x.itemName,itemSku:x.itemSku,purchaseUnitCode:x.purchaseUnitCode,purchaseUnitLabel:x.purchaseUnitLabel,quantity:x.quantity,receivedQuantity:x.receivedQuantity,remainingQuantity:x.remainingQuantity,unitCostMinor:x.unitCostMinor,lineNetMinor:x.lineNetMinor,lineTaxMinor:x.lineTaxMinor,lineTotalMinor:x.lineTotalMinor,receivedCostMinor:x.receivedCostMinor,priceVarianceMinor:x.priceVarianceMinor};
 });
 if(new Set(lines.map(x=>x.id)).size!==lines.length||new Set(lines.map(x=>x.itemId)).size!==lines.length||sum(lines.map(x=>x.lineNetMinor))!==BigInt(order.subtotalMinor)||sum(lines.map(x=>x.lineTaxMinor))!==BigInt(order.taxMinor)||sum(lines.map(x=>x.priceVarianceMinor))!==BigInt(v.priceVarianceMinor))throw Error("Purchase order line totals do not reconcile.");
 const fulfillmentStatus=lines.every(x=>x.receivedQuantity===0)?"NOT_RECEIVED":lines.every(x=>x.remainingQuantity===0)?"RECEIVED":"PARTIAL";
 const canReceive=order.status==="ISSUED"&&lines.some(x=>x.remainingQuantity>0);
 if(v.fulfillmentStatus!==fulfillmentStatus||v.canReceive!==canReceive)throw Error("Purchase order fulfillment evidence is inconsistent.");
 const receipts=v.receipts.map((x:unknown):OrderReceipt=>{
  if(!object(x)||!uuid(x.id)||!date(x.receivedAt)||!minor(x.totalMinor)||!nullableText(x.supplierReference)||!text(x.settlementMethod)||!x.settlementMethod.trim())throw Error("Invalid receipt history.");
  return {id:x.id,receivedAt:x.receivedAt,totalMinor:x.totalMinor,supplierReference:x.supplierReference,settlementMethod:x.settlementMethod};
 });
 const receiptSum=sum(receipts.map(x=>x.totalMinor));
 if(new Set(receipts.map(x=>x.id)).size!==receipts.length||receipts.length!==Math.min(v.receiptCount,100)||receiptSum>BigInt(v.receivedTotalMinor)||(v.receiptCount===receipts.length&&receiptSum!==BigInt(v.receivedTotalMinor))||((v.receiptCount===0)!==(fulfillmentStatus==="NOT_RECEIVED")))throw Error("Purchase order receipt history does not reconcile.");
 return {...order,lines,fulfillmentStatus,canReceive,receivedTotalMinor:v.receivedTotalMinor,priceVarianceMinor:v.priceVarianceMinor,receiptCount:v.receiptCount,receipts};
}
