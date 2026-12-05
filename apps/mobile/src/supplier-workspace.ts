import {getCurrencyMeta} from "@tradeos/contracts";
import type {MobileCatalogItem,MobileSupplier,MobileSupplierDetail,MobileSupplierInput} from "./api-client";
import {parseMinorAmount,creditTerms} from "./customer-payment";
export const canManageSuppliers=(role:string)=>["OWNER","ADMIN","MANAGER","INVENTORY","ACCOUNTANT"].includes(role);
export const canPaySuppliers=(role:string)=>["OWNER","ADMIN","MANAGER","ACCOUNTANT"].includes(role);
export type PurchaseLineDraft={itemId:string;purchaseUnitCode:string;quantity:string;cost:string};
export type PurchaseSettlement="SUPPLIER_CREDIT"|"CASH"|"MOMO"|"CARD"|"BANK"|"OTHER";
export type SupplierTransaction={type:"PURCHASE_RECEIVE_CREATE";payload:{supplierId:string;purchaseOrderId?:string;supplierReference?:string;settlementMethod:PurchaseSettlement;moneyAccountId?:string;lines:Array<{itemId:string;purchaseUnitCode:string;purchaseOrderLineId?:string;quantity:number;unitCostMinor:number}>}}|{type:"SUPPLIER_PAYMENT_CREATE";payload:{supplierId:string;amountMinor:number;method:Exclude<PurchaseSettlement,"SUPPLIER_CREDIT">;moneyAccountId:string;providerReference?:string}}|{type:"PURCHASE_RETURN_CREATE";payload:{supplierId:string;originalPurchaseId:string;recoveryMethod:"CREDIT_NOTE";lines:Array<{purchaseLineId:string;quantity:number;sourceLocation:"AVAILABLE"|"QUARANTINE"}>}};
export function supplierInput(d:{name:string;phone:string;email:string;address:string;terms:string},role:string):MobileSupplierInput{
 const name=d.name.trim(),phone=d.phone.trim(),email=d.email.trim(),address=d.address.trim();
 if(!name||name.length>160||phone.length>40||email.length>254||address.length>500||(email&&!email.includes("@")))throw new Error("Check supplier contact information.");
 return {name,phone:phone||null,email:email||null,address:address||null,...(canPaySuppliers(role)?{paymentTermsDays:creditTerms(d.terms)}:{})};
}
export function purchaseInput(supplier:MobileSupplier,drafts:PurchaseLineDraft[],catalog:MobileCatalogItem[],businessId:string,reference:string,settlementMethod:PurchaseSettlement,moneyAccountId?:string,currencyCode="GHS"):Extract<SupplierTransaction,{type:"PURCHASE_RECEIVE_CREATE"}>{
 if(!supplier.active||!drafts.length||drafts.length>100)throw new Error("Select an active supplier and 1–100 lines.");
 if(settlementMethod!=="SUPPLIER_CREDIT"&&!moneyAccountId)throw new Error("Select the account used to pay.");
 const lines=drafts.map(l=>{
   const item=catalog.find(i=>i.id===l.itemId&&i.businessId===businessId&&i.active&&i.trackStock&&i.kind==="PRODUCT");
   if(!item?.units.some(u=>u.code===l.purchaseUnitCode&&u.canPurchase))throw new Error("Select a valid purchase unit.");
   const quantity=Number(l.quantity);
   if(!/^\d+(?:\.\d{1,8})?$/.test(l.quantity.trim())||!Number.isFinite(quantity)||quantity<=0||quantity>1e6)throw new Error("Enter a valid quantity.");
   return {itemId:l.itemId,purchaseUnitCode:l.purchaseUnitCode,quantity,unitCostMinor:parseMinorAmount(l.cost,true,currencyCode)};
 });
 return {type:"PURCHASE_RECEIVE_CREATE",payload:{supplierId:supplier.id,supplierReference:reference.trim(),settlementMethod,...(settlementMethod!=="SUPPLIER_CREDIT"&&moneyAccountId?{moneyAccountId}:{}),lines}};
}
export function supplierPayment(supplier:MobileSupplier,amount:string,method:Exclude<PurchaseSettlement,"SUPPLIER_CREDIT">,account:string,reference:string,currencyCode="GHS"):Extract<SupplierTransaction,{type:"SUPPLIER_PAYMENT_CREATE"}>{
 const amountMinor=parseMinorAmount(amount,false,currencyCode);
 if(supplier.active!==true||!Number.isSafeInteger(supplier.balanceMinor)||supplier.balanceMinor<0||amountMinor>supplier.balanceMinor||!account.trim()||!["CASH","MOMO","CARD","BANK","OTHER"].includes(method)||reference.trim().length>200)throw new Error("Payment must not exceed the outstanding balance; select a valid account.");
 return {type:"SUPPLIER_PAYMENT_CREATE",payload:{supplierId:supplier.id,amountMinor,method,moneyAccountId:account,providerReference:reference.trim()}};
}

/** Do not use a legacy aggregate that mixes currencies or assume missing
 * records represent zero. New server evidence is optional for older clients. */
export function verifiedSupplierPayable(detail:MobileSupplierDetail,businessId:string,currencyCode:string):number|null{
 const safe=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v);
 const minor=(v:unknown):v is number=>safe(v)&&v>=0;
 const validCode=(v:unknown):v is string=>typeof v==="string"&&/^[A-Z]{3}$/.test(v);
 if(!getCurrencyMeta(currencyCode)||detail.businessId!==businessId||!Array.isArray(detail.currencyTotals)||!Array.isArray(detail.obligations)||!Array.isArray(detail.ledger)||detail.ledger.length>200)return null;
 const totals=detail.currencyTotals;
 if(totals.some(t=>!t||!validCode(t.currencyCode)||!safe(t.balanceMinor)||!minor(t.openMinor)||!minor(t.ledgerCount)||!minor(t.obligationCount)))return null;
 const codes=new Set(totals.map(t=>t.currencyCode));
 if(codes.size!==totals.length||new Set(detail.ledger.map(l=>l?.id)).size!==detail.ledger.length||new Set(detail.obligations.map(o=>o?.id)).size!==detail.obligations.length)return null;
 if(detail.ledger.some(l=>!l||typeof l.id!=="string"||!codes.has(l.currencyCode)||!safe(l.balanceDeltaMinor)||l.balanceDeltaMinor===0)||detail.obligations.some(o=>!o||typeof o.id!=="string"||!o.currencyCode||!codes.has(o.currencyCode)||!minor(o.originalMinor)||!minor(o.openMinor)||o.openMinor>o.originalMinor))return null;
 const sum=(v:number[])=>v.reduce((n,x)=>n+BigInt(x),0n);
 const ledgerCount=sum(totals.map(t=>t.ledgerCount));
 if(BigInt(detail.ledger.length)!==(ledgerCount>200n?200n:ledgerCount))return null;
 for(const t of totals){
  const ledger=detail.ledger.filter(l=>l.currencyCode===t.currencyCode),obligations=detail.obligations.filter(o=>o.currencyCode===t.currencyCode);
  if(obligations.length!==t.obligationCount||sum(obligations.map(o=>o.openMinor))!==BigInt(t.openMinor)||ledger.length>t.ledgerCount||(ledger.length===t.ledgerCount&&sum(ledger.map(l=>l.balanceDeltaMinor))!==BigInt(t.balanceMinor)))return null;
 }
 return totals.find(t=>t.currencyCode===currencyCode)?.balanceMinor??0;
}
