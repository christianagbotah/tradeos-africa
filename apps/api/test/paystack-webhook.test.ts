import {describe,it,expect} from "vitest";
import {createHmac} from "node:crypto";
import {authenticatePaystackWebhook,readPaystackChargeHint} from "../src/payment-providers/paystack-webhook.js";
import {validateMerchantGatewayCredentials} from "../src/payment-providers/merchant-schemas.js";
const nowSeconds=1796814000,old="whsec_synthetic_old_123",next="whsec_synthetic_new_123";
const rawBody=Buffer.from(JSON.stringify({event:"charge.success",data:{id:123,reference:"TOS_12345",domain:"test",status:"success",amount:500,currency:"GHS",channel:"mobile_money",customer:{email:"private@example.test"}}}));
const digest=(secret:string,body=rawBody,t=nowSeconds)=>createHmac("sha512",secret).update(t+".").update(body).digest("hex");
const signed=(body=rawBody,t=nowSeconds)=>({rawBody:body,signature:"t="+t+",v1=whk_new:"+digest(next,body,t),policy:{mode:"TIMESTAMPED" as const,secrets:[old,next]},nowSeconds});
describe("Paystack merchant webhook authentication",()=>{
 it("accepts exact raw bytes and rotated secret signatures",()=>{
  const input=signed();
  expect(authenticatePaystackWebhook({...input,signature:"t="+nowSeconds+",v1=whk_old:"+digest(old)+",v1=whk_new:"+digest(next)})).toBe(true);
  expect(authenticatePaystackWebhook(input)).toBe(true);
  expect(authenticatePaystackWebhook({...input,policy:{mode:"TIMESTAMPED",secrets:[old]}})).toBe(false);
 });
 it("rejects tampered bodies, expired/future timestamps, duplicate timestamps, malformed signatures and wrong merchant secret",()=>{
  const input=signed();
  for(const invalid of [
   {...input,rawBody:Buffer.concat([rawBody,Buffer.from(" ")])},
   signed(rawBody,nowSeconds-301),signed(rawBody,nowSeconds+301),
   {...input,signature:input.signature+",t="+nowSeconds},
   {...input,signature:"t="+nowSeconds+",v1=whk_new:bad"},
   {...input,policy:{mode:"TIMESTAMPED" as const,secrets:["whsec_other_business_123"]}},
  ])expect(authenticatePaystackWebhook(invalid)).toBe(false);
 });
 it("explicitly supports legacy accounts without permitting downgrade",()=>{
  const apiSecret="sk_test_synthetic_merchant",legacySignature=createHmac("sha512",apiSecret).update(rawBody).digest("hex");
  const policy={mode:"LEGACY" as const,apiSecret};
  expect(authenticatePaystackWebhook({rawBody,legacySignature,policy,nowSeconds})).toBe(true);
  expect(authenticatePaystackWebhook({rawBody,legacySignature,policy,nowSeconds,signature:"invalid"})).toBe(false);
  expect(authenticatePaystackWebhook({rawBody,legacySignature,policy:{mode:"TIMESTAMPED",secrets:[next]},nowSeconds})).toBe(false);
 });
 it("returns bounded metadata only for valid charge hints in the original environment",()=>{
  const hint=readPaystackChargeHint(signed(),"TEST");
  expect(hint).toMatchObject({reference:"TOS_12345",transactionId:"123",environment:"TEST",amountMinor:500,currencyCode:"GHS",method:"MOMO"});
  expect(JSON.stringify(hint)).not.toContain("private@example.test");
  expect(readPaystackChargeHint(signed(),"LIVE")).toBeNull();
  expect(readPaystackChargeHint(signed(Buffer.from("{}")),"TEST")).toBeNull();
 });
 it("accepts optional signing secret in encrypted credential schema and rejects API key as signing secret",()=>{
  const secretKey="sk_test_synthetic_merchant";
  expect(validateMerchantGatewayCredentials("PAYSTACK","TEST",{secretKey,webhookSecret:next})).toEqual({secretKey,webhookSecret:next});
  expect(()=>validateMerchantGatewayCredentials("PAYSTACK","TEST",{secretKey,webhookSecret:secretKey})).toThrow(/signing secret/);
 });
});
