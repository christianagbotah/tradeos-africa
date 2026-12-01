import {formatMoneyInput,parseMoneyInput,getCurrencyMeta} from "@tradeos/contracts";
import {uuid,type DocumentScope} from "./commercial-documents.js";
import type {SupplierContact} from "./supplier-directory.js";
import type {PurchaseOrder} from "./purchase-order-directory.js";
export type PurchaseCatalogItem={id:string;name:string;sku:string|null;units:{code:string;label:string}[]};
export type DraftLine={itemId:string;purchaseUnitCode:string;quantity:string;cost:string};
export type PurchaseDraft={requestId:string;supplierId:string;notes:string;delivery:string;lines:DraftLine[];revision?:{id:string;expectedUpdatedAt:string}};
export type PurchaseDraftInput={businessId:string;branchId:string;clientRequestId:string;supplierId:string;notes:string;expectedCurrencyCode:string;expectedDeliveryDate?:string;lines:{itemId:string;purchaseUnitCode:string;quantity:number;unitCostMinor:number}[]};
export const canDraftPurchaseOrders=(role:string)=>["OWNER","ADMIN","MANAGER","INVENTORY"].includes(role);
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==="object"&&!Array.isArray(x);
export function parsePurchaseCatalog(raw:unknown,businessId:string):PurchaseCatalogItem[]{
 if(!object(raw)||!Array.isArray(raw.items))throw Error("Purchase catalog could not be verified.");
 const items:PurchaseCatalogItem[]=[];
 for(const value of raw.items){
  if(!object(value)||value.businessId!==businessId||!uuid(value.id)||typeof value.name!=="string"||!(value.sku===null||typeof value.sku==="string")||!Array.isArray(value.units))throw Error("Purchase catalog scope invalid.");
  if(value.active!==true||value.trackStock!==true||value.kind!=="PRODUCT")continue;
  const units=value.units.filter((u:unknown)=>object(u)&&u.canPurchase===true).map((u:unknown)=>{
   if(!object(u)||typeof u.code!=="string"||!u.code||u.code.length>40||typeof u.label!=="string")throw Error("Invalid purchase unit.");
   return {code:u.code,label:u.label};
  });
  if(new Set(units.map(u=>u.code)).size!==units.length)throw Error("Duplicate purchase units.");
  if(units.length)items.push({id:value.id,name:value.name,sku:value.sku,units});
 }
 if(new Set(items.map(i=>i.id)).size!==items.length)throw Error("Duplicate catalog references.");
 return items;
}
export function newPurchaseDraft(requestId:string,order?:PurchaseOrder):PurchaseDraft{
 if(!uuid(requestId))throw Error("Valid request reference required.");
 if(!order)return {requestId,supplierId:"",notes:"",delivery:"",lines:[]};
 if(order.status!=="DRAFT")throw Error("Only unissued drafts can be revised.");
 return {requestId,supplierId:order.supplierId,notes:order.notes,delivery:order.expectedDeliveryDate??"",revision:{id:order.id,expectedUpdatedAt:order.updatedAt},lines:order.lines.map(l=>({itemId:l.itemId,purchaseUnitCode:l.purchaseUnitCode,quantity:String(l.quantity),cost:formatMoneyInput(l.unitCostMinor,order.currencyCode)??""}))};
}
export function buildPurchaseDraft(d:PurchaseDraft,scope:DocumentScope,suppliers:SupplierContact[],catalog:PurchaseCatalogItem[]):PurchaseDraftInput{
 if(!uuid(scope.businessId)||!uuid(scope.branchId)||!uuid(d.requestId)||!getCurrencyMeta(scope.currencyCode)||!suppliers.some(s=>s.id===d.supplierId&&s.active))throw Error("Select a valid active supplier and workspace.");
 if(d.lines.length===0||d.lines.length>50||d.notes.trim().length>2000||new Set(d.lines.map(l=>l.itemId)).size!==d.lines.length)throw Error("Add 1–50 distinct purchase items and valid notes.");
 if(d.delivery&&(!/^\d{4}-\d{2}-\d{2}$/.test(d.delivery)||!Number.isFinite(Date.parse(d.delivery))||new Date(d.delivery).toISOString().slice(0,10)!==d.delivery))throw Error("Select a valid delivery date.");
 const lines=d.lines.map(l=>{
  if(!catalog.some(i=>i.id===l.itemId&&i.units.some(u=>u.code===l.purchaseUnitCode)))throw Error("Choose an eligible purchase unit.");
  const qty=l.quantity.trim(),quantity=Number(qty),cost=l.cost.trim();
  if(!/^\d+(?:\.\d{1,8})?$/.test(qty)||!Number.isFinite(quantity)||quantity<=0||quantity>1e6||Math.abs(quantity*1e8-Math.round(quantity*1e8))>.001)throw Error("Quantity must be positive with up to eight decimals.");
  const unitCostMinor=/^\d+(?:\.\d+)?$/.test(cost)&&cost.length<=40?parseMoneyInput(cost,scope.currencyCode):null;
  if(unitCostMinor===null||unitCostMinor<0)throw Error("Enter a valid unit cost in the business currency.");
  return {itemId:l.itemId,purchaseUnitCode:l.purchaseUnitCode,quantity,unitCostMinor};
 });
 return {businessId:scope.businessId,branchId:scope.branchId,clientRequestId:d.requestId,supplierId:d.supplierId,notes:d.notes.trim(),expectedCurrencyCode:scope.currencyCode,...(d.delivery?{expectedDeliveryDate:d.delivery}:{}),lines};
}
export function verifySavedPurchaseDraft(order:PurchaseOrder,input:PurchaseDraftInput,id?:string):PurchaseOrder{
 if((id&&order.id!==id)||order.businessId!==input.businessId||order.branchId!==input.branchId||order.currencyCode!==input.expectedCurrencyCode||order.status!=="DRAFT"||order.supplierId!==input.supplierId||order.notes!==input.notes||order.expectedDeliveryDate!==(input.expectedDeliveryDate??null)||order.lines.length!==input.lines.length||order.lines.some((line,i)=>{const x=input.lines[i];return !x||line.itemId!==x.itemId||line.purchaseUnitCode!==x.purchaseUnitCode||line.quantity!==x.quantity||line.unitCostMinor!==x.unitCostMinor;}))throw Error("Saved draft differs from reviewed request. Reload the original order.");
 return order;
}

export const canControlPurchaseOrders=(role:string)=>["OWNER","ADMIN","MANAGER"].includes(role);
export function reviewedPurchaseStatus(order:PurchaseOrder,scope:DocumentScope,action:"issue"|"cancel"){
 if(order.businessId!==scope.businessId||order.branchId!==scope.branchId||order.currencyCode!==scope.currencyCode||!uuid(order.id)||!Number.isFinite(Date.parse(order.updatedAt))||!Number.isSafeInteger(order.receiptCount)||order.receiptCount<0||!Number.isSafeInteger(order.receivedTotalMinor)||order.receivedTotalMinor<0||order.status==="CANCELLED"||(action==="issue"&&order.status!=="DRAFT"))throw Error("Order action is unavailable. Reload the current order.");
 return {businessId:scope.businessId,branchId:scope.branchId,expectedCurrencyCode:scope.currencyCode,expectedUpdatedAt:order.updatedAt,expectedReceiptCount:order.receiptCount,expectedReceivedTotalMinor:order.receivedTotalMinor};
}
