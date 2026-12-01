import {it,expect} from "vitest";
import {parsePosElectronicReadiness,parsePosHostedCheckout,collectiblePosSale} from "./desktop-electronic-payment.js";
import type {PostedSaleDetail} from "./desktop-api-client.js";
const id="11111111-1111-4111-8111-111111111111",b="22222222-2222-4222-8222-222222222222",branch="33333333-3333-4333-8333-333333333333";
it("enables only the configured live provider, not a silent fallback",()=>{
 expect(parsePosElectronicReadiness({businessId:b,preferredProvider:"HUBTEL",enabled:true},b,"GHS").enabled).toBe(true);
 expect(parsePosElectronicReadiness({businessId:b,preferredProvider:"PAYSTACK",enabled:true},b,"GHS").enabled).toBe(false);
 expect(parsePosElectronicReadiness({businessId:b,preferredProvider:"HUBTEL",enabled:true},b,"USD").enabled).toBe(false);
 expect(()=>parsePosElectronicReadiness({businessId:"other",preferredProvider:"HUBTEL",enabled:true},b,"GHS")).toThrow();
});
it("validates exact pending sale scope and official hosted payment URL",()=>{
 const sale={id,businessId:b,branchId:branch,status:"OPEN",currencyCode:"GHS",totalMinor:4500,payments:[{method:"MOMO",status:"PENDING",amountMinor:4500}]} as PostedSaleDetail;
 expect(collectiblePosSale(sale,b,branch,id,4500)).toBe(true);
 expect(collectiblePosSale({...sale,status:"COMPLETED"},b,branch,id,4500)).toBe(false);
 expect(collectiblePosSale(sale,b,"other",id,4500)).toBe(false);
 const checkout={saleId:id,attemptId:b,state:"READY",amountMinor:4500,checkoutUrl:"https://pay.hubtel.com/test"};
 expect(parsePosHostedCheckout({checkout},id,4500)).toBe(checkout.checkoutUrl);
 for(const checkoutUrl of ["http://pay.hubtel.com/test","https://pay.hubtel.com.evil.test/","https://abc@pay.hubtel.com/"])expect(()=>parsePosHostedCheckout({checkout:{...checkout,checkoutUrl}},id,4500)).toThrow();
 expect(()=>parsePosHostedCheckout({checkout:{...checkout,amountMinor:1}},id,4500)).toThrow();
});

import {verifiedPaymentUrl} from "./desktop-electronic-payment.js";
it("rejects unsafe external browser destinations",()=>{
 expect(verifiedPaymentUrl("https://pay.hubtel.com/checkout/example")).toBe("https://pay.hubtel.com/checkout/example");
 for(const raw of ["https://pay.hubtel.com.evil.test/a","https://user@pay.hubtel.com/a","https://pay.hubtel.com:444/a","https://pay.hubtel.com/a#x","http://pay.hubtel.com/a","file:///tmp/x","https://pay.hubtel.com/a b"])expect(()=>verifiedPaymentUrl(raw)).toThrow();
});
