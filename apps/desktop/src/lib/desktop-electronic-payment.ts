import type {PostedSaleDetail} from "./desktop-api-client.js";
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const minor=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>0;
export type PosElectronicReadiness={provider:string;enabled:boolean};
export function parsePosElectronicReadiness(raw:unknown,businessId:string,currencyCode:string):PosElectronicReadiness{
 if(!object(raw)||raw.businessId!==businessId||typeof raw.preferredProvider!=="string"||!/^[-_A-Z0-9]{1,40}$/.test(raw.preferredProvider)||typeof raw.enabled!=="boolean")throw Error("Electronic collection readiness could not be verified.");
 return {provider:raw.preferredProvider,enabled:raw.enabled===true&&raw.preferredProvider==="HUBTEL"&&currencyCode==="GHS"};
}
export function collectiblePosSale(sale:PostedSaleDetail,businessId:string,branchId:string,saleId:string,amountMinor:number):boolean{
 return !!sale&&uuid(saleId)&&sale.id===saleId&&sale.businessId===businessId&&sale.branchId===branchId&&sale.status==="OPEN"&&sale.currencyCode==="GHS"&&minor(amountMinor)&&sale.totalMinor===amountMinor&&Array.isArray(sale.payments)&&sale.payments.length===1&&sale.payments[0]?.status==="PENDING"&&["MOMO","CARD"].includes(sale.payments[0]?.method??"")&&sale.payments[0]?.amountMinor===amountMinor;
}
export function parsePosHostedCheckout(raw:unknown,saleId:string,amountMinor:number):string{
 if(!object(raw)||!object(raw.checkout))throw Error("Provider checkout could not be verified.");
 const v=raw.checkout;
 if(!uuid(saleId)||v.saleId!==saleId||!uuid(v.attemptId)||v.amountMinor!==amountMinor||!minor(amountMinor)||!["READY","PENDING_VERIFICATION"].includes(String(v.state))||typeof v.checkoutUrl!=="string")throw Error("Provider checkout reference or amount did not match.");
 return verifiedPaymentUrl(v.checkoutUrl);
}
export function verifiedPaymentUrl(raw:string):string{
 if(raw.length>4096||/[\s\x00-\x1f\x7f]/.test(raw))throw Error("Invalid payment page.");
 const url=new URL(raw);
 if(url.protocol!=="https:"||url.hostname!=="pay.hubtel.com"||url.port||url.username||url.password||url.hash)throw Error("Untrusted payment page.");
 return url.toString();
}
