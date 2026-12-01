const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const states=["PREPARED","INITIATING","READY","OUTCOME_UNKNOWN","REVIEW_REQUIRED","RECONCILED"];
const methods=["MOMO","CARD"];
const providers=["HUBTEL","PAYSTACK","FLUTTERWAVE","STRIPE","PESAPAL","DPO","MPESA"];
const uuid=(v:unknown):v is string=>typeof v==="string"&&UUID.test(v);
const date=(v:unknown):v is string=>typeof v==="string"&&Number.isFinite(Date.parse(v));
export type HostedEvidenceEntry={attemptId:string;saleId:string;provider:"PAYSTACK"|"FLUTTERWAVE";state:string;amountMinor:number;paymentMethod:string;recordedPayment:"VERIFIED_RECEIPT"|"UNPAID_OR_UNCONFIRMED"|"REVIEW_REQUIRED";updatedAt:string};
export type HostedEvidenceSnapshot={businessId:string;branchId:string;preferredProvider:string;admittedMethods:string[];attempts:HostedEvidenceEntry[];hasMore:boolean};
export function readHostedEvidence(raw:unknown,businessId:string,branchId:string):HostedEvidenceSnapshot{
 if(!obj(raw)||raw.businessId!==businessId||raw.branchId!==branchId||!uuid(businessId)||!uuid(branchId)||typeof raw.preferredProvider!=="string"||!providers.includes(raw.preferredProvider)||raw.collectionEnabled!==false||raw.releaseStatus!=="ROUTES_NOT_RELEASED"||typeof raw.hasMore!=="boolean"||!Array.isArray(raw.admittedMethods)||raw.admittedMethods.some(v=>typeof v!=="string"||!methods.includes(v))||new Set(raw.admittedMethods).size!==raw.admittedMethods.length||!Array.isArray(raw.attempts)||raw.attempts.length>50)throw Error("Payment evidence does not match this branch.");
 const ids=new Set<string>(),sales=new Set<string>();
 const attempts:HostedEvidenceEntry[]=raw.attempts.map((v:unknown)=>{
  if(!obj(v)||!uuid(v.attemptId)||!uuid(v.saleId)||ids.has(v.attemptId)||sales.has(v.saleId)||(v.provider!=="PAYSTACK"&&v.provider!=="FLUTTERWAVE")||typeof v.state!=="string"||!states.includes(v.state)||v.currencyCode!=="GHS"||typeof v.expectedAmountMinor!=="string"||!/^[1-9][0-9]*$/.test(v.expectedAmountMinor)||!Number.isSafeInteger(Number(v.expectedAmountMinor))||typeof v.paymentMethod!=="string"||!methods.includes(v.paymentMethod)||(v.recordedPayment!=="VERIFIED_RECEIPT"&&v.recordedPayment!=="UNPAID_OR_UNCONFIRMED"&&v.recordedPayment!=="REVIEW_REQUIRED")||(v.recordedPayment==="VERIFIED_RECEIPT"&&v.state!=="RECONCILED")||(v.recordedPayment==="UNPAID_OR_UNCONFIRMED"&&v.state==="RECONCILED")||v.bankSettlementVerified!==false||!date(v.updatedAt))throw Error("Payment evidence is incomplete or inconsistent.");
  ids.add(v.attemptId);sales.add(v.saleId);
  return {attemptId:v.attemptId,saleId:v.saleId,provider:v.provider,state:v.state,amountMinor:Number(v.expectedAmountMinor),paymentMethod:v.paymentMethod,recordedPayment:v.recordedPayment,updatedAt:v.updatedAt};
 });
 return {businessId,branchId,preferredProvider:raw.preferredProvider,admittedMethods:raw.admittedMethods as string[],attempts,hasMore:raw.hasMore};
}
