import {randomBytes} from "node:crypto";
import {withTransaction,type DatabaseClient,type DatabasePool} from "../db.js";
import {AuthError} from "../auth/security.js";
import {recordCashbookEntry} from "../commerce/cashbook.js";
import {unsealMerchantGatewayCredentials} from "./vault.js";
import {requireHostedLiveAdmission,hostedLiveProvider,type HostedLiveProvider,type HostedLiveAdmission} from "./live-readiness.js";
import {PaystackHostedAdapter,FlutterwaveHostedAdapter,GatewayAdapterError,type GatewayTender,type GatewayVerification} from "./hosted-adapters.js";

type State="PREPARED"|"INITIATING"|"READY"|"OUTCOME_UNKNOWN"|"REVIEW_REQUIRED"|"RECONCILED";
type Attempt={id:string;business_id:string;branch_id:string;sale_id:string;payment_id:string;admission_id:string;provider_code:HostedLiveProvider;credential_revision:number;client_reference:string;expected_amount_minor:string;currency_code:string;payment_method:GatewayTender;clearing_account_id:string;state:State;checkout_url:string|null;provider_transaction_id:string|null;verified_at:Date|null};
type Scope={businessId:string;branchId:string;saleId:string};
type Sale={id:string;business_id:string;branch_id:string;status:string;total_minor:string;currency_code:string;cashier_staff_id:string|null};
type Payment={id:string;business_id:string;branch_id:string;sale_id:string;status:string;amount_minor:string;currency_code:string;method:GatewayTender;provider_reference:string|null};
const COLUMNS="id,business_id,branch_id,sale_id,payment_id,admission_id,provider_code,credential_revision,client_reference,expected_amount_minor::text,currency_code,payment_method,clearing_account_id,state,checkout_url,provider_transaction_id,verified_at";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RETURN_URL="https://tradeosafrica.lightworldtech.com/gateway-live-return";
function fail(message:string,code:string,status=409):never{throw new AuthError(message,status,code);}
function validScope(s:Scope){if(![s.businessId,s.branchId,s.saleId].every(x=>typeof x==="string"&&UUID.test(x)))fail("Valid sale scope is required.","HOSTED_LIVE_SCOPE_INVALID",400);}
function amount(a:Attempt):number{const n=Number(a.expected_amount_minor);if(!Number.isSafeInteger(n)||n<=0)fail("Original amount is not representable.","HOSTED_LIVE_AMOUNT_INVALID");return n;}
function checkout(a:Attempt){
 return {attemptId:a.id,saleId:a.sale_id,providerCode:a.provider_code,state:a.state,amountMinor:amount(a),currencyCode:a.currency_code,checkoutUrl:a.state==="READY"?a.checkout_url:null,paid:a.state==="RECONCILED"};
}
async function lockSale(tx:DatabaseClient,s:Scope):Promise<Sale>{
 const row=(await tx.query<Sale>("SELECT id,business_id,branch_id,status,total_minor::text,currency_code,cashier_staff_id FROM sales WHERE business_id=$1 AND branch_id=$2 AND id=$3 FOR UPDATE",[s.businessId,s.branchId,s.saleId])).rows[0];
 if(!row)fail("Original sale not found in this branch.","HOSTED_LIVE_SALE_NOT_FOUND",404);
 return row;
}
async function lockPayments(tx:DatabaseClient,s:Scope):Promise<Payment>{
 const rows=(await tx.query<Payment>("SELECT id,business_id,branch_id,sale_id,status,amount_minor::text,currency_code,method,provider_reference FROM payments WHERE business_id=$1 AND sale_id=$2 ORDER BY id FOR UPDATE",[s.businessId,s.saleId])).rows;
 if(rows.length!==1||!rows[0]||rows[0].branch_id!==s.branchId)fail("Original payment is not a single branch-scoped payment.","HOSTED_LIVE_PAYMENT_INVALID");
 return rows[0];
}
async function findAttempt(tx:DatabaseClient,s:Scope):Promise<Attempt|null>{
 return (await tx.query<Attempt>("SELECT "+COLUMNS+" FROM hosted_gateway_live_attempts WHERE business_id=$1 AND branch_id=$2 AND sale_id=$3 FOR UPDATE",[s.businessId,s.branchId,s.saleId])).rows[0]??null;
}
function assertCanonical(s:Sale,p:Payment,a:Attempt,paid=false){
 if(s.id!==a.sale_id||s.business_id!==a.business_id||s.branch_id!==a.branch_id||p.id!==a.payment_id||p.business_id!==a.business_id||p.branch_id!==a.branch_id||p.sale_id!==a.sale_id||
 s.currency_code!=="GHS"||p.currency_code!==s.currency_code||a.currency_code!==s.currency_code||s.total_minor!==a.expected_amount_minor||p.amount_minor!==a.expected_amount_minor||p.method!==a.payment_method||
 (paid?(s.status!=="COMPLETED"||p.status!=="SUCCEEDED"||p.provider_reference!==a.provider_transaction_id):(s.status!=="OPEN"||p.status!=="PENDING"||p.provider_reference!==null)))
 fail("Original sale/payment no longer matches its immutable provider attempt.","HOSTED_LIVE_CANONICAL_MISMATCH");
 amount(a);
}
async function event(tx:DatabaseClient,a:Attempt,kind:State|"UNPAID"){
 await tx.query("INSERT INTO hosted_gateway_live_events(business_id,attempt_id,event_type) VALUES($1,$2,$3)",[a.business_id,a.id,kind]);
}
async function transition(tx:DatabaseClient,a:Attempt,next:State,link?:string){
 const row=(await tx.query<Attempt>("UPDATE hosted_gateway_live_attempts SET state=$3,checkout_url=COALESCE(checkout_url,$4),updated_at=now() WHERE business_id=$1 AND id=$2 AND state=$5 RETURNING "+COLUMNS,[a.business_id,a.id,next,link??null,a.state])).rows[0];
 if(!row)fail("The original attempt changed; review it before continuing.","HOSTED_LIVE_ATTEMPT_CHANGED");
 await event(tx,row,next);return row;
}
async function keyFor(tx:DatabaseClient,a:Attempt){
 const c=(await tx.query<{revision:number;encrypted_credentials:Buffer;nonce:Buffer;auth_tag:Buffer;key_version:1}>(
  "SELECT revision,encrypted_credentials,nonce,auth_tag,key_version FROM business_merchant_gateway_credentials WHERE business_id=$1 AND provider_code=$2 AND environment='LIVE' AND status='VERIFIED' AND revision=$3 FOR SHARE",[a.business_id,a.provider_code,a.credential_revision])).rows[0];
 if(!c||!c.encrypted_credentials||!c.nonce||!c.auth_tag)fail("The original merchant credential revision is unavailable. Review with the original provider.","HOSTED_LIVE_CREDENTIAL_CHANGED");
 const secret=unsealMerchantGatewayCredentials(a.business_id,a.provider_code,"LIVE",{encrypted:c.encrypted_credentials,nonce:c.nonce,tag:c.auth_tag,keyVersion:c.key_version}).secretKey;
 if(!secret)fail("Original provider credential is unavailable.","HOSTED_LIVE_CREDENTIAL_INVALID");
 return secret;
}
function providerAdapter(a:Attempt,secret:string,fetchImpl?:typeof fetch){
 return a.provider_code==="PAYSTACK"?new PaystackHostedAdapter(secret,fetchImpl,"LIVE"):new FlutterwaveHostedAdapter(secret,fetchImpl,"LIVE");
}
function reviewed(a:Attempt,admission:HostedLiveAdmission){
 if(admission.id!==a.admission_id||admission.credentialRevision!==a.credential_revision||admission.clearingAccountId!==a.clearing_account_id||admission.method!==a.payment_method||admission.provider!==a.provider_code)
 fail("The original admission no longer matches the selected provider.","HOSTED_LIVE_ADMISSION_CHANGED");
}
/** Internal atomic preparation. Caller must have created the canonical OPEN
 * sale and its PENDING payment in the SAME transaction. No network call.
 * No public route may prepare a random legacy or sandbox sale. */
export async function prepareHostedLiveAttempt(tx:DatabaseClient,s:Scope,provider:HostedLiveProvider,paymentId:string){
 validScope(s);
 if(!hostedLiveProvider(provider)||!UUID.test(paymentId))fail("Invalid provider or payment identity.","HOSTED_LIVE_SCOPE_INVALID",400);
 const sale=await lockSale(tx,s),payment=await lockPayments(tx,s);
 const prior=await findAttempt(tx,s);
 if(prior){
  if(prior.provider_code!==provider||prior.payment_id!==paymentId)fail("An original provider attempt already exists.","HOSTED_LIVE_PROVIDER_CONFLICT");
  assertCanonical(sale,payment,prior,prior.state==="RECONCILED");
  return checkout(prior);
 }
 if(payment.id!==paymentId||sale.status!=="OPEN"||payment.status!=="PENDING"||payment.provider_reference!==null||sale.currency_code!=="GHS"||payment.currency_code!=="GHS"||payment.amount_minor!==sale.total_minor||!["MOMO","CARD"].includes(payment.method))fail("Canonical unpaid sale is not collectible.","HOSTED_LIVE_PAYMENT_INVALID");
 const admission=await requireHostedLiveAdmission(tx,s.businessId,s.branchId,provider,payment.method);
 // Lock the immutable admission to serialize creation with its revocation FK.
 await tx.query("SELECT id FROM hosted_gateway_live_admissions WHERE business_id=$1 AND id=$2 FOR UPDATE",[s.businessId,admission.id]);
 const original=await requireHostedLiveAdmission(tx,s.businessId,s.branchId,provider,payment.method);
 if(original.id!==admission.id||original.credentialRevision!==admission.credentialRevision||original.clearingAccountId!==admission.clearingAccountId)fail("Admission changed.","HOSTED_LIVE_ADMISSION_CHANGED");
 const row=(await tx.query<Attempt>("INSERT INTO hosted_gateway_live_attempts(business_id,branch_id,sale_id,payment_id,admission_id,provider_code,credential_revision,client_reference,expected_amount_minor,currency_code,payment_method,clearing_account_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'GHS',$10,$11) RETURNING "+COLUMNS,[s.businessId,s.branchId,s.saleId,payment.id,admission.id,provider,admission.credentialRevision,"TOL-"+randomBytes(12).toString("hex"),sale.total_minor,payment.method,admission.clearingAccountId])).rows[0]!;
 await event(tx,row,"PREPARED");
 return checkout(row);
}

/** One durable claim before any external POST. A lost reply must never create
 * a second checkout. This service is intentionally not registered as a route. */
export async function initializeHostedLiveCheckout(pool:DatabasePool,input:Scope&{customerEmail:string;fetchImpl?:typeof fetch}){
 validScope(input);
 const email=typeof input.customerEmail==="string"?input.customerEmail.trim():"";
 if(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))fail("A valid customer email is required for hosted checkout.","HOSTED_LIVE_EMAIL_REQUIRED",400);
 const claim=await withTransaction(pool,async tx=>{
  const sale=await lockSale(tx,input),payment=await lockPayments(tx,input),a=await findAttempt(tx,input);
  if(!a)fail("Original provider attempt is required.","HOSTED_LIVE_ATTEMPT_NOT_FOUND",404);
  assertCanonical(sale,payment,a,a.state==="RECONCILED");
  if(a.state==="RECONCILED")return {claimed:false as const,a};
  // No new collection or resume link if credentials, branch, admission or preference changed.
  reviewed(a,await requireHostedLiveAdmission(tx,a.business_id,a.branch_id,a.provider_code,a.payment_method));
  const secret=await keyFor(tx,a);
  if(a.state!=="PREPARED")return {claimed:false as const,a};
  const next=await transition(tx,a,"INITIATING");
  return {claimed:true as const,a:next,secret};
 });
 if(!claim.claimed)return checkout(claim.a);
 const {a,secret}=claim;
 let link:string|undefined;
 try{
  const target=new URL(RETURN_URL);target.searchParams.set("sale",a.sale_id);
  const result=await providerAdapter(a,secret,input.fetchImpl).initialize({reference:a.client_reference,amountMinor:amount(a),currencyCode:a.currency_code,method:a.payment_method,customerEmail:email,returnUrl:target.toString()});
  if(result.reference===a.client_reference)link=result.checkoutUrl;
 }catch{/* A remote checkout may already exist. Preserve uncertainty; never repeat POST. */}
 return withTransaction(pool,async tx=>{
  const sale=await lockSale(tx,input),payment=await lockPayments(tx,input),current=await findAttempt(tx,input);
  if(!current||current.id!==a.id)fail("Original attempt changed.","HOSTED_LIVE_ATTEMPT_CHANGED");
  if(current.state!=="INITIATING")return checkout(current);
  assertCanonical(sale,payment,current);
  return checkout(await transition(tx,current,link?"READY":"OUTCOME_UNKNOWN",link));
 });
}

/** Independently verify the immutable reference, never callback status or
 * amount. Verification of an existing sale is allowed after preference
 * changes but requires the original merchant key revision. */
export async function verifyHostedLiveCheckout(pool:DatabasePool,input:Scope&{fetchImpl?:typeof fetch}){
 validScope(input);
 const claim=await withTransaction(pool,async tx=>{
  const sale=await lockSale(tx,input),payment=await lockPayments(tx,input),a=await findAttempt(tx,input);
  if(!a)fail("Original provider attempt is required.","HOSTED_LIVE_ATTEMPT_NOT_FOUND",404);
  assertCanonical(sale,payment,a,a.state==="RECONCILED");
  if(a.state==="RECONCILED")return {reconciled:true as const,a};
  if(!["INITIATING","READY","OUTCOME_UNKNOWN"].includes(a.state))fail("The original payment needs review before verification.","HOSTED_LIVE_REVIEW_REQUIRED");
  // Serialize rate-limit claims per attempt; append-only evidence survives retries.
  const recent=(await tx.query<{id:string}>("SELECT id FROM hosted_gateway_live_events WHERE business_id=$1 AND attempt_id=$2 AND event_type='VERIFY_REQUESTED' AND occurred_at>now()-interval '30 seconds' LIMIT 1",[a.business_id,a.id])).rows[0];
  if(recent)fail("Wait before checking the original payment again.","HOSTED_LIVE_VERIFY_THROTTLED",429);
  const secret=await keyFor(tx,a);
  await tx.query("INSERT INTO hosted_gateway_live_events(business_id,attempt_id,event_type) VALUES($1,$2,'VERIFY_REQUESTED')",[a.business_id,a.id]);
  return {reconciled:false as const,a,secret};
 });
 if(claim.reconciled)return checkout(claim.a);
 const {a,secret}=claim;
 const req={reference:a.client_reference,amountMinor:amount(a),currencyCode:a.currency_code,method:a.payment_method};
 let evidence:GatewayVerification;
 try{
  const adapter=providerAdapter(a,secret,input.fetchImpl);
  evidence=adapter instanceof PaystackHostedAdapter?await adapter.verify(req):await adapter.verifyByReference(req);
 }catch(error){
  if(error instanceof GatewayAdapterError&&["GATEWAY_VERIFICATION_MISMATCH","GATEWAY_VERIFICATION_ENVIRONMENT_MISMATCH"].includes(error.code)){
   await withTransaction(pool,async tx=>{
    await lockSale(tx,input);await lockPayments(tx,input);const current=await findAttempt(tx,input);
    if(current&&current.id===a.id&&["INITIATING","READY","OUTCOME_UNKNOWN"].includes(current.state))await transition(tx,current,"REVIEW_REQUIRED");
   });
  }
  throw error;
 }
 return withTransaction(pool,async tx=>{
  const sale=await lockSale(tx,input),payment=await lockPayments(tx,input),current=await findAttempt(tx,input);
  if(!current||current.id!==a.id)fail("Original attempt changed.","HOSTED_LIVE_ATTEMPT_CHANGED");
  assertCanonical(sale,payment,current,current.state==="RECONCILED");
  if(current.state==="RECONCILED"){
   if(evidence.status==="PAID"&&evidence.transactionId!==current.provider_transaction_id)fail("Conflicting provider confirmation.","HOSTED_LIVE_REPLAY_CONFLICT");
   return checkout(current);
  }
  if(!["INITIATING","READY","OUTCOME_UNKNOWN"].includes(current.state))fail("Original attempt needs review.","HOSTED_LIVE_REVIEW_REQUIRED");
  // Original key must still exist and have same revision after network IO.
  await keyFor(tx,current);
  if(evidence.status!=="PAID"){await event(tx,current,"UNPAID");return checkout(current);}
  if(evidence.reference!==current.client_reference||evidence.amountMinor!==amount(current)||evidence.currencyCode!==current.currency_code||evidence.method!==current.payment_method||!evidence.transactionId)
   fail("Provider evidence does not match the original sale.","HOSTED_LIVE_EVIDENCE_MISMATCH");
  const account=(await tx.query<{id:string}>("SELECT id FROM money_accounts WHERE business_id=$1 AND id=$2 AND currency_code=$3 AND method=$4 AND provider=$5 AND kind='OTHER' AND active AND (branch_id IS NULL OR branch_id=$6) FOR SHARE",[current.business_id,current.clearing_account_id,current.currency_code,current.payment_method,current.provider_code,current.branch_id])).rows[0];
  if(!account)fail("The original provider clearing account is unavailable.","HOSTED_LIVE_CLEARING_ACCOUNT_CHANGED");
  const occurredAt=new Date().toISOString();
  // Same DB transaction: if the exact clearing account, unique provider ID,
  // canonical sale or ledger check fails, no partial payment can be posted.
  await tx.query("UPDATE payments SET status='SUCCEEDED',provider_reference=$2,received_at=$3 WHERE id=$1 AND status='PENDING'",[payment.id,evidence.transactionId,occurredAt]);
  await recordCashbookEntry(tx,{businessId:current.business_id,branchId:current.branch_id,moneyAccountId:current.clearing_account_id,currencyCode:current.currency_code,method:current.payment_method,amountDeltaMinor:amount(current),entryType:"SALE_RECEIPT",sourceType:"PAYMENT",sourceId:payment.id,actorStaffId:sale.cashier_staff_id,idempotencyKey:"sale-payment:"+payment.id,occurredAt});
  await tx.query("UPDATE sales SET status='COMPLETED',completed_at=$2 WHERE id=$1 AND status='OPEN'",[sale.id,occurredAt]);
  const done=(await tx.query<Attempt>("UPDATE hosted_gateway_live_attempts SET state='RECONCILED',provider_transaction_id=$3,verified_at=now(),updated_at=now() WHERE business_id=$1 AND id=$2 RETURNING "+COLUMNS,[current.business_id,current.id,evidence.transactionId])).rows[0]!;
  await event(tx,done,"RECONCILED");
  await tx.query("INSERT INTO audit_events(business_id,branch_id,actor_staff_id,event_type,entity_type,entity_id,correlation_id,payload,occurred_at) VALUES($1,$2,$3,'HOSTED_SALE_PAYMENT_VERIFIED','SALE',$4,$5,$6::jsonb,$7)",[current.business_id,current.branch_id,sale.cashier_staff_id,sale.id,current.client_reference,JSON.stringify({provider:current.provider_code,paymentId:payment.id,amountMinor:amount(current),providerTransactionId:evidence.transactionId}),occurredAt]);
  await tx.query("INSERT INTO outbox_events(business_id,branch_id,aggregate_type,aggregate_id,event_type,payload,occurred_at) VALUES($1,$2,'SALE',$3,'SALE_COMPLETED',$4::jsonb,$5)",[current.business_id,current.branch_id,sale.id,JSON.stringify({saleId:sale.id,totalMinor:amount(current),verifiedProvider:current.provider_code}),occurredAt]);
  return checkout(done);
 });
}
