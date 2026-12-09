import {createHmac,timingSafeEqual,createHash} from "node:crypto";

/** Server-only authentication boundary for one already selected merchant and
 * environment. Callers must never select credentials from untrusted tenant
 * metadata or search every merchant's keys. No HTTP route or financial posting.
 * See https://paystack.com/docs/v2/developer-tools/integration/webhooks */
type SecretPolicy={mode:"TIMESTAMPED";secrets:readonly string[]}|{mode:"LEGACY";apiSecret:string};
const hex=/^[a-f0-9]{128}$/;
const key=/^whsec_[A-Za-z0-9_-]{8,505}$/;
const maxBody=256*1024;
const safeEqual=(expected:Buffer,received:string)=>hex.test(received)&&timingSafeEqual(expected,Buffer.from(received,"hex"));
export function authenticatePaystackWebhook(input:{rawBody:Buffer;signature?:unknown;legacySignature?:unknown;policy:SecretPolicy;nowSeconds:number}):boolean{
 const {rawBody,signature,legacySignature,policy,nowSeconds}=input;
 if(!Buffer.isBuffer(rawBody)||rawBody.length===0||rawBody.length>maxBody||!Number.isSafeInteger(nowSeconds)||nowSeconds<=0)return false;
 // A present modern header must never fall back to the legacy signature.
 if(policy.mode==="LEGACY"){
  if(signature!==undefined||typeof legacySignature!=="string"||!/^sk_(test|live)_[A-Za-z0-9_-]{8,500}$/.test(policy.apiSecret))return false;
  return safeEqual(createHmac("sha512",policy.apiSecret).update(rawBody).digest(),legacySignature);
 }
 if(typeof signature!=="string"||signature.length>4096||policy.secrets.length<1||policy.secrets.length>2||!policy.secrets.every(s=>key.test(s)))return false;
 let timestamp:string|undefined;
 const signatures:string[]=[];
 for(const part of signature.split(",")){
  const split=part.indexOf("=");
  if(split<0)continue;
  const name=part.slice(0,split).trim(),value=part.slice(split+1).trim();
  if(name==="t"){
   if(timestamp!==undefined||! /^(0|[1-9][0-9]{0,15})$/.test(value))return false;
   timestamp=value;
  }else if(name==="v1"){
   const match=/^whk_[A-Za-z0-9_-]{1,128}:([a-f0-9]{128})$/.exec(value);
   if(match)signatures.push(match[1]!);
  }
 }
 if(timestamp===undefined||signatures.length===0||signatures.length>4)return false;
 const signedAt=Number(timestamp);
 if(!Number.isSafeInteger(signedAt)||Math.abs(nowSeconds-signedAt)>300)return false;
 let matched=false;
 for(const secret of policy.secrets){
  const digest=createHmac("sha512",secret).update(timestamp+".").update(rawBody).digest();
  for(const candidate of signatures)matched=safeEqual(digest,candidate)||matched;
 }
 return matched;
}

export type PaystackChargeHint={reference:string;transactionId:string;environment:"TEST"|"LIVE";amountMinor:number;currencyCode:string;method:"MOMO"|"CARD"|"BANK";bodySha256:string};
/** Authenticated hint only. The original persisted attempt and independent
 * provider verification must still match before any receipt can be posted.
 * Raw bodies, customer details, card authorization and secrets are not returned. */
export function readPaystackChargeHint(input:Parameters<typeof authenticatePaystackWebhook>[0],expectedEnvironment:"TEST"|"LIVE"):PaystackChargeHint|null{
 if(!authenticatePaystackWebhook(input))return null;
 let event:unknown;
 try{event=JSON.parse(input.rawBody.toString("utf8"));}catch{return null;}
 const record=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==="object"&&!Array.isArray(v);
 if(!record(event)||event.event!=="charge.success"||!record(event.data))return null;
 const d=event.data;
 if(d.domain!==expectedEnvironment.toLowerCase()||d.status!=="success"||typeof d.reference!=="string"||!/^[A-Za-z0-9_-]{4,36}$/.test(d.reference)||typeof d.amount!=="number"||!Number.isSafeInteger(d.amount)||d.amount<=0||typeof d.currency!=="string"||!/^[A-Z]{3}$/.test(d.currency))return null;
 const transactionId=typeof d.id==="number"&&Number.isSafeInteger(d.id)&&d.id>0?String(d.id):typeof d.id==="string"&&/^[1-9][0-9]{0,127}$/.test(d.id)?d.id:null;
 const method=d.channel==="mobile_money"?"MOMO":d.channel==="card"?"CARD":d.channel==="bank_transfer"?"BANK":null;
 if(!transactionId||!method)return null;
 return {reference:d.reference,transactionId,environment:expectedEnvironment,amountMinor:d.amount,currencyCode:d.currency,method,bodySha256:createHash("sha256").update(input.rawBody).digest("hex")};
}
