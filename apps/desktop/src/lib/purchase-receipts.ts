import {getCurrencyMeta,validPurchaseReturnTotals,summarizeListedPurchaseReturns,type PurchaseReturnTotals} from "@tradeos/contracts";
import {uuid} from "./commercial-documents.js";
export type ReceiptScope={businessId:string;branchId:string};
export type PurchaseReceiptRow={id:string;supplierId:string;supplierName:string;supplierReference:string|null;purchaseOrderId:string|null;purchaseOrderNumber:string|null;currencyCode:string;totalMinor:number;settlementMethod:string;receivedAt:string;receiverName:string|null;lineCount:number};
export type ReceiptLine={id:string;itemId:string;itemName:string;purchaseOrderLineId:string|null;purchaseUnitCode:string;purchaseQuantity:number;stockUnitCode:string;stockQuantity:number;unitCostMinor:number;lineCostMinor:number;returnedQuantity:number;remainingQuantity:number;returnedRecoveryMinor:number};
export type ReturnCase={id:string;recoveryMethod:string;supplierRecoveryMinor:number;inventoryValueRemovedMinor:number;purchasePriceVarianceMinor:number;occurredAt:string};
export type PurchaseReceiptDetail={purchase:Omit<PurchaseReceiptRow,"lineCount">&ReceiptScope&{status:"RECEIVED"|"VOIDED"};lines:ReceiptLine[];returnTotals:PurchaseReturnTotals|null;returns:ReturnCase[]};
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const text=(v:unknown):v is string=>typeof v==="string"&&!!v.trim();
const optional=(v:unknown):v is string|null=>v===null||typeof v==="string";
const nullableId=(v:unknown):v is string|null=>v===null||uuid(v);
const minor=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;
const date=(v:unknown):v is string=>text(v)&&Number.isFinite(Date.parse(v));
const quantity=(v:unknown):v is number=>typeof v==="number"&&Number.isFinite(v)&&v>=0&&Number.isSafeInteger(Math.round(v*1e8));
const units=(v:number)=>BigInt(Math.round(v*1e8));
const sum=(v:number[])=>v.reduce((n,x)=>n+BigInt(x),0n);
const unique=(rows:{id:string}[])=>new Set(rows.map(x=>x.id)).size===rows.length;
const methods=["CASH","MOMO","BANK","CARD","OTHER","SUPPLIER_CREDIT"];
function row(v:unknown):Omit<PurchaseReceiptRow,"lineCount">{
 if(!object(v)||!uuid(v.id)||!uuid(v.supplierId)||!text(v.supplierName)||!optional(v.supplierReference)||!nullableId(v.purchaseOrderId)||!optional(v.purchaseOrderNumber)||!text(v.currencyCode)||!getCurrencyMeta(v.currencyCode)||!minor(v.totalMinor)||!text(v.settlementMethod)||!methods.includes(v.settlementMethod)||!date(v.receivedAt)||!optional(v.receiverName))throw Error("Receipt evidence is invalid.");
 return {id:v.id,supplierId:v.supplierId,supplierName:v.supplierName,supplierReference:v.supplierReference,purchaseOrderId:v.purchaseOrderId,purchaseOrderNumber:v.purchaseOrderNumber,currencyCode:v.currencyCode,totalMinor:v.totalMinor,settlementMethod:v.settlementMethod,receivedAt:v.receivedAt,receiverName:v.receiverName};
}
export function parsePurchaseReceipts(raw:unknown,scope:ReceiptScope):PurchaseReceiptRow[]{
 if(!object(raw)||raw.businessId!==scope.businessId||raw.branchId!==scope.branchId||!Array.isArray(raw.purchases)||raw.purchases.length>100)throw Error("Receipt directory scope is invalid.");
 const rows=raw.purchases.map((v:unknown)=>{const p=row(v);if(!object(v)||!minor(v.lineCount)||v.lineCount===0)throw Error("Receipt line count invalid.");return {...p,lineCount:v.lineCount};});
 if(!unique(rows))throw Error("Duplicate purchase receipts.");return rows;
}
export function parsePurchaseReceipt(raw:unknown,scope:ReceiptScope,id:string):PurchaseReceiptDetail{
 if(!object(raw)||!object(raw.purchase)||raw.purchase.id!==id||raw.purchase.businessId!==scope.businessId||raw.purchase.branchId!==scope.branchId||!(raw.purchase.status==="RECEIVED"||raw.purchase.status==="VOIDED")||!Array.isArray(raw.lines)||raw.lines.length===0||raw.lines.length>100||!Array.isArray(raw.returns)||raw.returns.length>25)throw Error("Purchase receipt scope or detail invalid.");
 const purchase={...row(raw.purchase),...scope,status:raw.purchase.status as "RECEIVED"|"VOIDED"};
 const lines=raw.lines.map((v:unknown):ReceiptLine=>{
  if(!object(v)||!uuid(v.id)||!uuid(v.itemId)||!text(v.itemName)||!nullableId(v.purchaseOrderLineId)||!text(v.purchaseUnitCode)||!text(v.stockUnitCode)||!quantity(v.purchaseQuantity)||v.purchaseQuantity<=0||!quantity(v.stockQuantity)||v.stockQuantity<=0||!quantity(v.returnedQuantity)||!quantity(v.remainingQuantity)||units(v.returnedQuantity)+units(v.remainingQuantity)!==units(v.purchaseQuantity)||!minor(v.unitCostMinor)||!minor(v.lineCostMinor)||!minor(v.returnedRecoveryMinor)||v.returnedRecoveryMinor>v.lineCostMinor)throw Error("Purchase quantity or line cost is inconsistent.");
  return {id:v.id,itemId:v.itemId,itemName:v.itemName,purchaseOrderLineId:v.purchaseOrderLineId,purchaseUnitCode:v.purchaseUnitCode,purchaseQuantity:v.purchaseQuantity,stockUnitCode:v.stockUnitCode,stockQuantity:v.stockQuantity,unitCostMinor:v.unitCostMinor,lineCostMinor:v.lineCostMinor,returnedQuantity:v.returnedQuantity,remainingQuantity:v.remainingQuantity,returnedRecoveryMinor:v.returnedRecoveryMinor};
 });
 if(!unique(lines)||sum(lines.map(l=>l.lineCostMinor))!==BigInt(purchase.totalMinor))throw Error("Purchase receipt total does not reconcile.");
 const listed=summarizeListedPurchaseReturns(raw.returns);
 if(!listed)throw Error("Return history is inconsistent.");
 const returns=raw.returns.map((v:unknown):ReturnCase=>{
  if(!object(v)||!uuid(v.id)||!text(v.recoveryMethod)||!["CREDIT_NOTE","CASH","MOMO","CARD","BANK","OTHER"].includes(v.recoveryMethod)||!date(v.occurredAt)||!minor(v.supplierRecoveryMinor)||!minor(v.inventoryValueRemovedMinor)||typeof v.purchasePriceVarianceMinor!=="number"||!Number.isSafeInteger(v.purchasePriceVarianceMinor))throw Error("Invalid return case.");
  return {id:v.id,recoveryMethod:v.recoveryMethod,supplierRecoveryMinor:v.supplierRecoveryMinor,inventoryValueRemovedMinor:v.inventoryValueRemovedMinor,purchasePriceVarianceMinor:v.purchasePriceVarianceMinor,occurredAt:v.occurredAt};
 });
 const t=raw.returnTotals;
 const complete=validPurchaseReturnTotals(t,purchase)&&t.count>=returns.length&&returns.length===Math.min(t.count,25)&&t.recoveryMinor<=purchase.totalMinor&&sum(lines.map(l=>l.returnedRecoveryMinor))===BigInt(t.recoveryMinor)&&listed.recoveryMinor<=t.recoveryMinor&&listed.inventoryRemovedMinor<=t.inventoryRemovedMinor&&(t.count!==returns.length||(listed.recoveryMinor===t.recoveryMinor&&listed.inventoryRemovedMinor===t.inventoryRemovedMinor&&listed.varianceMinor===t.varianceMinor));
 // Receipt facts remain usable if the separate return aggregate cannot be verified.
 return {purchase,lines,returns,returnTotals:complete?t:null};
}
