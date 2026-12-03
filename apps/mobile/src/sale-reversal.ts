import { remainingSaleQuantity, saleQuantityUnits } from "@tradeos/contracts";
import type {MobileSaleDetail,MobileCatalogItem} from "./api-client";
export const canReverseSale=(role:string)=>["OWNER","ADMIN","MANAGER","CASHIER"].includes(role);
export const refundMethods=["ORIGINAL_METHOD","CASH","MOMO","CARD","BANK","CUSTOMER_CREDIT"] as const;
export type RefundMethod=typeof refundMethods[number];
export type Disposition="RESTOCK"|"QUARANTINE"|"DISCARD"|"NOT_RETURNED"|"NOT_APPLICABLE";
export type ReturnLine={saleLineId:string;quantity:number;disposition:Disposition};
export type ReplacementLine={itemId:string;saleUnitCode:string;quantity:number};
export type SaleReversal={type:"RETURN_CREATE";payload:{originalSaleId:string;reason:string;refundMethod:RefundMethod;expectedRefundTotalMinor?:number;lines:ReturnLine[]}}|{type:"EXCHANGE_CREATE";payload:{originalSaleId:string;reason:string;settlementMethod:RefundMethod;expectedNetDifferenceMinor?:number;returnedLines:ReturnLine[];replacementLines:ReplacementLine[]}};
const nonnegativeFinite=(n:unknown):n is number=>typeof n==="number"&&Number.isFinite(n)&&n>=0;
const validQuantity=(n:unknown):n is number=>nonnegativeFinite(n)&&n>0&&n<=1e6&&Number(n.toFixed(8))===n;
const validMinor=(n:unknown):n is number=>typeof n==="number"&&Number.isSafeInteger(n)&&n>=0;
export function returnable(line:MobileSaleDetail["lines"][number]){
 const remaining=remainingSaleQuantity(line.quantity,line.quantityReturned);
 const supplied=line.quantityReturnable;
 if(supplied==null)return remaining;
 // Older servers serialized the raw binary subtraction; accept only that exact
 // legacy projection, never arbitrary extra precision or a larger limit.
 if(supplied===line.quantity-line.quantityReturned)return remaining;
 if(saleQuantityUnits(supplied)===null)return 0;
 return Math.min(remaining,supplied);
}
function replacementPrice(sale:MobileSaleDetail,l:ReplacementLine,catalog:readonly MobileCatalogItem[]){
 const items=catalog.filter(i=>i.id===l.itemId&&i.businessId===sale.businessId&&i.active);
 const units=items.length===1?items[0]!.units.filter(u=>u.code===l.saleUnitCode&&u.canSell):[];
 const price=units.length===1?units[0]!.defaultSalePriceMinor:null;
 if(!validQuantity(l.quantity)||!validMinor(price))throw new Error("Check replacement items, units and prices.");
 return price;
}
function addMinor(total:number,part:number){
 if(!validMinor(part)||!validMinor(total+part))throw new Error("Reversal amount exceeds supported precision.");
 return total+part;
}
export function availableDispositions(line:MobileSaleDetail["lines"][number]):readonly Disposition[]{
 return line.itemKind==="PRODUCT"?["RESTOCK","QUARANTINE","DISCARD","NOT_RETURNED"]:line.itemKind==="PREPARED_PRODUCT"?["DISCARD","NOT_RETURNED","NOT_APPLICABLE"]:["NOT_APPLICABLE"];
}
export function positiveQuantity(text:string){
 const quantity=Number(text);
 if(!/^\d+(?:\.\d{1,8})?$/.test(text.trim())||!Number.isFinite(quantity)||quantity<=0||quantity>1e6)throw new Error("Enter a positive quantity with up to eight decimal places.");
 return quantity;
}
export function buildReversal(sale:MobileSaleDetail,reason:string,method:RefundMethod,returned:ReturnLine[],replacement:ReplacementLine[],catalog:readonly MobileCatalogItem[],exchange:boolean):SaleReversal{
 if(!["COMPLETED","PARTIALLY_REFUNDED"].includes(sale.status))throw new Error("This sale is not returnable.");
 if(!reason.trim()||reason.trim().length>1000||!returned.length)throw new Error("Select items and enter a return reason.");
 if(!refundMethods.includes(method)||method==="CUSTOMER_CREDIT"&&!sale.customer?.id)throw new Error("Choose an eligible refund method.");
 if(new Set(returned.map(l=>l.saleLineId)).size!==returned.length)throw new Error("Return each sale line once.");
 for(const l of returned){
   const original=sale.lines.find(x=>x.id===l.saleLineId);
   if(!original||!validQuantity(l.quantity)||l.quantity>returnable(original)||!availableDispositions(original).includes(l.disposition))throw new Error("Check return quantities and stock disposition.");
 }
 if(!exchange)return {type:"RETURN_CREATE",payload:{originalSaleId:sale.id,reason:reason.trim(),refundMethod:method,lines:returned}};
 if(returned.some(l=>l.disposition==="NOT_RETURNED"))throw new Error("Exchanges require the item to be returned.");
 if(!replacement.length)throw new Error("Add a replacement item.");
 for(const l of replacement){
   replacementPrice(sale,l,catalog);
 }
 return {type:"EXCHANGE_CREATE",payload:{originalSaleId:sale.id,reason:reason.trim(),settlementMethod:method,returnedLines:returned,replacementLines:replacement}};
}

export function guardedReversal(sale:MobileSaleDetail,request:SaleReversal,catalog:readonly MobileCatalogItem[]):SaleReversal{
 if(sale.reversalAmountGuard!==true)throw new Error("This server does not yet support confirmed reversal amounts.");
 if(request.payload.originalSaleId!==sale.id)throw new Error("Original sale changed. Review the reversal again.");
 // Revalidate the canonical request at confirmation, not just at draft creation.
 request=request.type==="RETURN_CREATE"
   ?buildReversal(sale,request.payload.reason,request.payload.refundMethod,request.payload.lines,[],catalog,false)
   :buildReversal(sale,request.payload.reason,request.payload.settlementMethod,request.payload.returnedLines,request.payload.replacementLines,catalog,true);
 const returned=request.type==="RETURN_CREATE"?request.payload.lines:request.payload.returnedLines;
 const refund=returned.reduce((sum,l)=>{
   const original=sale.lines.find(x=>x.id===l.saleLineId);
   if(!original||!validMinor(original.unitNetMinor)||!validMinor(original.unitTaxMinor))throw new Error("Original price details are unavailable.");
   return addMinor(addMinor(sum,Math.round(original.unitNetMinor*l.quantity)),Math.round(original.unitTaxMinor*l.quantity));
 },0);
 if(!Number.isSafeInteger(refund)||refund<0)throw new Error("Refund amount exceeds supported precision.");
 if(request.type==="RETURN_CREATE")return {...request,payload:{...request.payload,expectedRefundTotalMinor:refund}};
 const replacement=request.payload.replacementLines.reduce((sum,l)=>{
   const price=replacementPrice(sale,l,catalog);
   return addMinor(sum,Math.round(price*l.quantity));
 },0);
 const difference=replacement-refund;
 if(!Number.isSafeInteger(difference))throw new Error("Exchange amount exceeds supported precision.");
 return {...request,payload:{...request.payload,expectedNetDifferenceMinor:difference}};
}
