import { randomUUID } from "node:crypto";
import {recordCashbookEntry,resolveMoneyAccount,CashbookError} from "../commerce/cashbook.js";
import type { FastifyInstance, FastifyReply } from "fastify";
import { restoreAdvanceAccount, applyAdvanceCommand, type AdvanceEvent } from "@tradeos/domain";
import { requireBusinessRole, type BusinessAccess, type BusinessRole } from "../auth/authorization.js";
import { authenticateAccessToken, AuthError } from "../auth/security.js";
import { withTransaction, type DatabaseClient, type DatabasePool } from "../db.js";

const roles: readonly BusinessRole[] = ["OWNER", "ADMIN"];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Scope = { businessId: string; branchId: string };
type Query = { businessId?: string; branchId?: string; customerId?: string };
type Actor = BusinessAccess & { staffId: string };
class AdvanceRequestError extends Error {
  readonly code: string; readonly statusCode: number;
  constructor(code: string, statusCode: number, message: string) { super(message); this.code=code; this.statusCode=statusCode; }
}
function requiredId(value: unknown): string {
  if (typeof value !== "string" || !uuid.test(value)) throw new AdvanceRequestError("INVALID_SCOPE",400,"Valid identifiers are required.");
  return value.toLowerCase();
}
function scope(query: Query): Scope {
  return { businessId: requiredId(query.businessId), branchId: requiredId(query.branchId) };
}
function object(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) {
    throw new AdvanceRequestError("INVALID_ADVANCE",400,"Unexpected or invalid advance fields.");
  }
  return value as Record<string,unknown>;
}
async function actor(pool: DatabasePool, authorization: string | undefined, s: Scope): Promise<Actor> {
  const auth = await authenticateAccessToken(pool,authorization);
  const access = await requireBusinessRole(pool,auth,s.businessId,roles);
  if (!access.staffId) throw new AuthError("An active staff actor is required.",403,"STAFF_ACTOR_REQUIRED");
  return { ...access,staffId:access.staffId };
}
async function verifyScope(client: DatabaseClient, s: Scope, a: Actor, _write: boolean) {
  const branch = await client.query("SELECT id FROM branches WHERE business_id=$1 AND id=$2 AND is_active=true FOR SHARE",[s.businessId,s.branchId]);
  if (!branch.rowCount) throw new AdvanceRequestError("BRANCH_NOT_FOUND",404,"Active branch not found.");
  const membership = await client.query(`SELECT m.id FROM business_memberships m JOIN staff st ON st.id=m.staff_id AND st.business_id=m.business_id
    JOIN businesses b ON b.id=m.business_id
    WHERE m.id=$1 AND m.business_id=$2 AND m.staff_id=$3 AND m.status='ACTIVE'
    AND m.role IN ('OWNER','ADMIN') AND st.is_active=true AND b.status='ACTIVE'  FOR SHARE OF m,st,b`,
    [a.membershipId,s.businessId,a.staffId]);
  if (!membership.rowCount) throw new AuthError("Business access is unavailable.",403,"BUSINESS_ACCESS_DENIED");
}
type Row={kind:"RECEIVE"|"ALLOCATE_TO_POSTED_SALE"|"REFUND_UNUSED";sale_id:string|null;obligation_id:string|null;id:string;business_id:string;branch_id:string;customer_id:string;actor_staff_id:string;money_account_id:string|null;command_id:string;revision:number;amount_minor:string;balance_after_minor:string;currency_code:string;note:string;occurred_at:Date};
function event(r:Row):AdvanceEvent{return {businessId:r.business_id,branchId:r.branch_id,customerId:r.customer_id,currencyCode:r.currency_code,commandId:r.command_id,actorStaffId:r.actor_staff_id,expectedRevision:r.revision-1,kind:r.kind??"RECEIVE",amountMinor:Number(r.amount_minor),sourceId:r.id,reason:r.note,revision:r.revision,liabilityDeltaMinor:r.kind==="RECEIVE"||r.kind===undefined?Number(r.amount_minor):-Number(r.amount_minor),balanceAfterMinor:Number(r.balance_after_minor)};}
function receipt(r:Row){return {...event(r),method:"CASH",moneyAccountId:r.money_account_id,occurredAt:r.occurred_at.toISOString(),evidence:"MANUAL_CASH_ATTESTATION",salesRevenueMinor:0};}
function movement(r:Row){return r.kind==="ALLOCATE_TO_POSTED_SALE"?{...event(r),saleId:r.sale_id,obligationId:r.obligation_id,occurredAt:r.occurred_at.toISOString(),cashMovementMinor:0,salesRevenueMinor:0}:r.kind==="REFUND_UNUSED"?{...event(r),moneyAccountId:r.money_account_id,method:"CASH",occurredAt:r.occurred_at.toISOString(),cashMovementMinor:-Number(r.amount_minor),salesRevenueMinor:0,evidence:"MANUAL_CASH_HANDOVER"}:receipt(r);}
function fail(e:unknown,reply:FastifyReply){
 if(e instanceof AdvanceRequestError||e instanceof AuthError||e instanceof CashbookError)return reply.code(e.statusCode).send({error:e.code,message:e.message});
 const pg=e as {code?:string}|null;
 if(pg?.code==="23505"||pg?.code==="23514")return reply.code(409).send({error:"ADVANCE_CONFLICT",message:"Advance receipt evidence changed. Refresh and review."});
 throw e;
}
async function currency(client:DatabaseClient,s:Scope){
 const r=await client.query<{currency_code:string}>("SELECT currency_code FROM businesses WHERE id=$1 AND status='ACTIVE' FOR SHARE",[s.businessId]);
 if(!r.rows[0])throw new AdvanceRequestError("BUSINESS_UNAVAILABLE",404,"Business unavailable.");
 return r.rows[0].currency_code;
}
async function history(client:DatabaseClient,s:Scope,customerId:string,currencyCode:string){
 const rows=await client.query<Row>("SELECT * FROM customer_advance_movements WHERE business_id=$1 AND branch_id=$2 AND customer_id=$3 AND currency_code=$4 ORDER BY revision LIMIT 10001",[s.businessId,s.branchId,customerId,currencyCode]);
 return {account:restoreAdvanceAccount({...s,customerId,currencyCode},rows.rows.map(event)),rows:rows.rows};
}
type RefundRow={id:string;business_id:string;branch_id:string;customer_id:string;requester_staff_id:string;money_account_id:string;command_id:string;currency_code:string;amount_minor:string;note:string;expected_advance_revision:number;requested_at:Date;revision:number;state:"REQUESTED"|"APPROVE"|"REJECT"|"CANCEL"|"PAY";last_actor_staff_id:string|null};
type RefundEventRow={id:string;refund_id:string;business_id:string;actor_staff_id:string;command_id:string;revision:number;action:string;note:string;occurred_at:Date};
function refundView(r:RefundRow){return {refundId:r.id,businessId:r.business_id,branchId:r.branch_id,customerId:r.customer_id,requesterStaffId:r.requester_staff_id,moneyAccountId:r.money_account_id,commandId:r.command_id,currencyCode:r.currency_code,amountMinor:Number(r.amount_minor),note:r.note,expectedAdvanceRevision:r.expected_advance_revision,requestedAt:r.requested_at.toISOString(),revision:r.revision,state:r.state,lastActorStaffId:r.last_actor_staff_id};}
function refundEventView(e:RefundEventRow){return {eventId:e.id,refundId:e.refund_id,actorStaffId:e.actor_staff_id,commandId:e.command_id,revision:e.revision,action:e.action,note:e.note,occurredAt:e.occurred_at.toISOString()};}
async function lockAdvance(client:DatabaseClient,s:Scope,customerId:string,currencyCode:string){
 await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",["customer-advance:"+s.businessId+":"+s.branchId+":"+customerId+":"+currencyCode]);
}
async function reservedAdvance(client:DatabaseClient,s:Scope,customerId:string,currencyCode:string){
 const result=await client.query<{reserved:string}>("SELECT advance_refund_reserved($1,$2,$3,$4::char(3)) AS reserved",[s.businessId,s.branchId,customerId,currencyCode]);
 const reserved=Number(result.rows[0]?.reserved);
 if(!Number.isSafeInteger(reserved)||reserved<0)throw new Error("Invalid refund reservation aggregate");
 return reserved;
}
async function refundById(client:DatabaseClient,s:Scope,id:string){
 return (await client.query<RefundRow>("SELECT * FROM customer_advance_refund_status WHERE business_id=$1 AND branch_id=$2 AND id=$3",[s.businessId,s.branchId,id])).rows[0];
}
async function assertUnusedRefundCommand(client:DatabaseClient,businessId:string,commandId:string){
 const r=await client.query("SELECT 1 FROM customer_advance_movements WHERE business_id=$1 AND command_id=$2 UNION ALL SELECT 1 FROM customer_advance_refund_requests WHERE business_id=$1 AND command_id=$2 UNION ALL SELECT 1 FROM customer_advance_refund_events WHERE business_id=$1 AND command_id=$2",[businessId,commandId]);
 if(r.rowCount)throw new AdvanceRequestError("COMMAND_CONFLICT",409,"Command identity already used.");
}
function registerRefundRoutes(app:FastifyInstance,pool:DatabasePool,endpoint:string){
 app.get<{Querystring:Query}>(endpoint+"/refunds",async(request,reply)=>{
  try{
   const s=scope(request.query),a=await actor(pool,request.headers.authorization,s),customerId=requiredId(request.query.customerId);
   const result=await withTransaction(pool,async client=>{
    await verifyScope(client,s,a,false);
    const c=await currency(client,s);
    await lockAdvance(client,s,customerId,c);
    if(!(await client.query("SELECT 1 FROM customers WHERE business_id=$1 AND id=$2",[s.businessId,customerId])).rowCount)throw new AdvanceRequestError("CUSTOMER_NOT_FOUND",404,"Customer not found.");
    const rows=await client.query<RefundRow>("SELECT * FROM customer_advance_refund_status WHERE business_id=$1 AND branch_id=$2 AND customer_id=$3 AND currency_code=$4 ORDER BY (state IN ('REQUESTED','APPROVE')) DESC,requested_at DESC,id DESC LIMIT 101",[s.businessId,s.branchId,customerId,c]);
    const reserved=await reservedAdvance(client,s,customerId,c);
    return {...s,customerId,currencyCode:c,reservedMinor:reserved,items:rows.rows.slice(0,100).map(refundView),hasMore:rows.rows.length>100};
   });
   return reply.header("Cache-Control","private, no-store").send(result);
  }catch(e){return fail(e,reply);}
 });
 app.post<{Querystring:Query;Body:unknown}>(endpoint+"/refunds",async(request,reply)=>{
  try{
   const s=scope(request.query),a=await actor(pool,request.headers.authorization,s),b=object(request.body,["customerId","moneyAccountId","commandId","expectedAdvanceRevision","amountMinor","note"]);
   const customerId=requiredId(b.customerId),moneyAccountId=requiredId(b.moneyAccountId),commandId=requiredId(b.commandId);
   if(typeof b.expectedAdvanceRevision!=="number"||!Number.isSafeInteger(b.expectedAdvanceRevision)||b.expectedAdvanceRevision<1||b.expectedAdvanceRevision>=10000||
    typeof b.amountMinor!=="number"||!Number.isSafeInteger(b.amountMinor)||b.amountMinor<=0||typeof b.note!=="string"||!b.note.trim()||b.note.trim().length>500||/[\u0000-\u001f\u007f]/.test(b.note))
    throw new AdvanceRequestError("INVALID_ADVANCE",400,"Valid advance revision, refund amount and reason required.");
   const expectedAdvanceRevision=b.expectedAdvanceRevision,amountMinor=b.amountMinor,note=b.note.trim();
   const result=await withTransaction(pool,async client=>{
    await verifyScope(client,s,a,true);
    const c=await currency(client,s);
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",["advance-command:"+s.businessId+":"+commandId]);
    const prior=(await client.query<RefundRow>("SELECT * FROM customer_advance_refund_status WHERE business_id=$1 AND command_id=$2",[s.businessId,commandId])).rows[0];
    if(prior){
     if(prior.branch_id!==s.branchId||prior.customer_id!==customerId||prior.requester_staff_id!==a.staffId||prior.money_account_id!==moneyAccountId||prior.expected_advance_revision!==expectedAdvanceRevision||Number(prior.amount_minor)!==amountMinor||prior.note!==note)throw new AdvanceRequestError("COMMAND_CONFLICT",409,"Refund command identity already used.");
     return {refund:refundView(prior),replayed:true};
    }
    await assertUnusedRefundCommand(client,s.businessId,commandId);
    if(!(await client.query("SELECT id FROM customers WHERE business_id=$1 AND id=$2 AND is_active=true FOR SHARE",[s.businessId,customerId])).rowCount)throw new AdvanceRequestError("CUSTOMER_UNAVAILABLE",404,"Active customer required.");
    await resolveMoneyAccount(client,{...s,currencyCode:c,method:"CASH",moneyAccountId});
    await lockAdvance(client,s,customerId,c);
    const h=await history(client,s,customerId,c);
    const reserved=await reservedAdvance(client,s,customerId,c);
    if(h.account.revision!==expectedAdvanceRevision)throw new AdvanceRequestError("REVISION_CONFLICT",409,"Refresh the advance balance.");
    if(reserved>0)throw new AdvanceRequestError("REFUND_PENDING",409,"Resolve the existing refund request before requesting another.");
    if(amountMinor>h.account.balanceMinor-reserved)throw new AdvanceRequestError("INSUFFICIENT_BALANCE",409,"Amount exceeds unreserved advance balance.");
    const id=randomUUID(),requestedAt=new Date().toISOString();
    await client.query(`INSERT INTO customer_advance_refund_requests(id,business_id,branch_id,customer_id,requester_staff_id,money_account_id,command_id,currency_code,amount_minor,note,expected_advance_revision,requested_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,[id,s.businessId,s.branchId,customerId,a.staffId,moneyAccountId,commandId,c,amountMinor,note,expectedAdvanceRevision,requestedAt]);
    await client.query(`INSERT INTO audit_events(business_id,branch_id,actor_staff_id,event_type,entity_type,entity_id,correlation_id,payload,occurred_at)
     VALUES($1,$2,$3,'CUSTOMER_ADVANCE_REFUND_REQUESTED','CUSTOMER_ADVANCE_REFUND',$4,$5,$6::jsonb,$7)`,[s.businessId,s.branchId,a.staffId,id,commandId,JSON.stringify({customerId,amountMinor,currencyCode:c}),requestedAt]);
    return {refund:refundView((await refundById(client,s,id))!),replayed:false};
   });
   return reply.header("Cache-Control","private, no-store").code(result.replayed?200:201).send(result);
  }catch(e){return fail(e,reply);}
 });
 app.post<{Querystring:Query;Params:{refundId:string};Body:unknown}>(endpoint+"/refunds/:refundId/decision",async(request,reply)=>{
  try{
   const s=scope(request.query),a=await actor(pool,request.headers.authorization,s),id=requiredId(request.params.refundId),b=object(request.body,["commandId","expectedRevision","action","note","expectedAdvanceRevision","cashHandedOver"]);
   const commandId=requiredId(b.commandId);
   if(typeof b.action!=="string"||!["APPROVE","REJECT","CANCEL","PAY"].includes(b.action)||typeof b.expectedRevision!=="number"||!Number.isSafeInteger(b.expectedRevision)||b.expectedRevision<0||b.expectedRevision>1||
    typeof b.note!=="string"||!b.note.trim()||b.note.trim().length>500||/[\u0000-\u001f\u007f]/.test(b.note)||
    (b.action==="PAY"?(b.cashHandedOver!==true||typeof b.expectedAdvanceRevision!=="number"||!Number.isSafeInteger(b.expectedAdvanceRevision)||b.expectedAdvanceRevision<1||b.expectedAdvanceRevision>=10000):(b.cashHandedOver!==undefined||b.expectedAdvanceRevision!==undefined)))
    throw new AdvanceRequestError("INVALID_ADVANCE",400,"Valid refund decision and reason required; payment requires actual cash handover confirmation.");
   const action=b.action,revision=b.expectedRevision+1,note=b.note.trim(),expectedAdvanceRevision=b.expectedAdvanceRevision;
   const result=await withTransaction(pool,async client=>{
    await verifyScope(client,s,a,true);
    const c=await currency(client,s);
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",["advance-command:"+s.businessId+":"+commandId]);
    const prior=(await client.query<RefundEventRow>("SELECT * FROM customer_advance_refund_events WHERE business_id=$1 AND command_id=$2",[s.businessId,commandId])).rows[0];
    if(prior){
     const r=await refundById(client,s,id);
     if(!r||prior.refund_id!==id||prior.actor_staff_id!==a.staffId||prior.revision!==revision||prior.action!==action||prior.note!==note)throw new AdvanceRequestError("COMMAND_CONFLICT",409,"Refund decision identity already used.");
     const p=action==="PAY"?(await client.query<Row>("SELECT * FROM customer_advance_movements WHERE business_id=$1 AND command_id=$2 AND kind='REFUND_UNUSED'",[s.businessId,commandId])).rows[0]:undefined;
     if(action==="PAY"&&(!p||p.revision!==Number(expectedAdvanceRevision)+1))throw new AdvanceRequestError("COMMAND_CONFLICT",409,"Refund handover identity differs.");
     return {refund:refundView(r),decision:refundEventView(prior),...(p?{payment:movement(p)}:{}),replayed:true};
    }
    await assertUnusedRefundCommand(client,s.businessId,commandId);
    const initial=await refundById(client,s,id);
    if(!initial||initial.currency_code!==c)throw new AdvanceRequestError("REFUND_NOT_FOUND",404,"Refund request unavailable.");
    const customerId=initial.customer_id,amountMinor=Number(initial.amount_minor),moneyAccountId=initial.money_account_id;
    if(action==="PAY"){
     // Customer and money account precede the scoped advance lock.
     if(!(await client.query("SELECT id FROM customers WHERE business_id=$1 AND id=$2 FOR UPDATE",[s.businessId,customerId])).rowCount)throw new AdvanceRequestError("CUSTOMER_NOT_FOUND",404,"Customer not found.");
     const cash=(await client.query("SELECT id FROM money_accounts WHERE business_id=$1 AND id=$2 AND active AND method='CASH' AND currency_code=$3 AND (branch_id IS NULL OR branch_id=$4) FOR UPDATE",[s.businessId,moneyAccountId,c,s.branchId])).rows[0];
     if(!cash)throw new AdvanceRequestError("CASH_ACCOUNT_UNAVAILABLE",409,"Original approved cash account unavailable.");
    }
    await lockAdvance(client,s,customerId,c);
    const r=await refundById(client,s,id);
    if(!r||r.revision!==revision-1)throw new AdvanceRequestError("REVISION_CONFLICT",409,"Refresh the refund request.");
    if(!((r.state==="REQUESTED"&&["APPROVE","REJECT"].includes(action)&&r.requester_staff_id!==a.staffId)||(r.state==="APPROVE"&&action==="REJECT"&&r.requester_staff_id!==a.staffId)||
      (["REQUESTED","APPROVE"].includes(r.state)&&action==="CANCEL"&&r.requester_staff_id===a.staffId)||
      (r.state==="APPROVE"&&action==="PAY"&&r.last_actor_staff_id!==a.staffId)))
      throw new AdvanceRequestError("REFUND_INDEPENDENCE_REQUIRED",409,"Refund approval must be independent; cash handover requires an approved refund and a different actor from its approver.");
    const occurredAt=new Date().toISOString();
    let payment:Row|undefined;
    if(action==="PAY"){
     const h=await history(client,s,customerId,c);
     if(h.account.revision!==expectedAdvanceRevision)throw new AdvanceRequestError("REVISION_CONFLICT",409,"Refresh the advance balance.");
     const reserved=await reservedAdvance(client,s,customerId,c);
     const balance=Number((await client.query<{balance:string}>("SELECT COALESCE(SUM(amount_delta_minor),0) AS balance FROM cashbook_entries WHERE business_id=$1 AND money_account_id=$2",[s.businessId,moneyAccountId])).rows[0]?.balance);
     if(!Number.isSafeInteger(balance)||balance<amountMinor||h.account.balanceMinor<reserved||reserved<amountMinor)throw new AdvanceRequestError("INSUFFICIENT_BALANCE",409,"Refund exceeds the recorded cash or reserved liability.");
     const paymentId=randomUUID();
     const next=applyAdvanceCommand(h.account,{...s,customerId,currencyCode:c,commandId,expectedRevision:Number(expectedAdvanceRevision),kind:"REFUND_UNUSED",amountMinor,sourceId:paymentId,actorStaffId:a.staffId,reason:note});
     payment=(await client.query<Row>(`INSERT INTO customer_advance_refund_payments(id,refund_id,business_id,branch_id,customer_id,actor_staff_id,money_account_id,command_id,revision,amount_minor,balance_after_minor,currency_code,note,occurred_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *, 'REFUND_UNUSED' AS kind,NULL::uuid AS sale_id,NULL::uuid AS obligation_id`,[paymentId,id,s.businessId,s.branchId,customerId,a.staffId,moneyAccountId,commandId,next.event.revision,amountMinor,next.account.balanceMinor,c,note,occurredAt])).rows[0]!;
     await recordCashbookEntry(client,{...s,currencyCode:c,method:"CASH",moneyAccountId,amountDeltaMinor:-amountMinor,entryType:"CUSTOMER_ADVANCE_REFUND",sourceType:"CUSTOMER_ADVANCE_REFUND",sourceId:paymentId,actorStaffId:a.staffId,idempotencyKey:"customer-advance-refund:"+paymentId,occurredAt});
    }
    const decision=(await client.query<RefundEventRow>(`INSERT INTO customer_advance_refund_events(id,business_id,refund_id,actor_staff_id,command_id,revision,action,note,occurred_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,[randomUUID(),s.businessId,id,a.staffId,commandId,revision,action,note,occurredAt])).rows[0]!;
    await client.query(`INSERT INTO audit_events(business_id,branch_id,actor_staff_id,event_type,entity_type,entity_id,correlation_id,payload,occurred_at)
     VALUES($1,$2,$3,$4,'CUSTOMER_ADVANCE_REFUND',$5,$6,$7::jsonb,$8)`,[s.businessId,s.branchId,a.staffId,"CUSTOMER_ADVANCE_REFUND_"+action,id,commandId,JSON.stringify({customerId,amountMinor,revision}),occurredAt]);
    return {refund:refundView((await refundById(client,s,id))!),decision:refundEventView(decision),...(payment?{payment:movement(payment)}:{}),replayed:false};
   });
   return reply.header("Cache-Control","private, no-store").code(result.replayed?200:201).send(result);
  }catch(e){return fail(e,reply);}
 });
}
export function registerCustomerAdvanceRoutes(app:FastifyInstance,pool:DatabasePool){
 const endpoint="/v1/customers/advances";
 registerRefundRoutes(app,pool,endpoint);
 app.get<{Querystring:Query}>(endpoint,async(request,reply)=>{
  try{
   const s=scope(request.query),a=await actor(pool,request.headers.authorization,s),customerId=requiredId(request.query.customerId);
   const result=await withTransaction(pool,async client=>{
    await verifyScope(client,s,a,false);
    const c=await currency(client,s);
    if(!(await client.query("SELECT id FROM customers WHERE business_id=$1 AND id=$2",[s.businessId,customerId])).rowCount)throw new AdvanceRequestError("CUSTOMER_NOT_FOUND",404,"Customer not found.");
    await lockAdvance(client,s,customerId,c);
    const h=await history(client,s,customerId,c);
    const reservedMinor=await reservedAdvance(client,s,customerId,c);
    return {...s,customerId,currencyCode:c,revision:h.account.revision,balanceMinor:h.account.balanceMinor,receivedMinor:h.account.receivedMinor,allocatedMinor:h.account.allocatedMinor,refundedMinor:h.account.refundedMinor,reservedMinor,availableMinor:h.account.balanceMinor-reservedMinor,receipts:h.rows.filter(r=>r.kind==="RECEIVE").slice(-100).reverse().map(receipt),movements:h.rows.slice(-100).reverse().map(movement),hasOlderReceipts:h.rows.length>100};
   });
   return reply.header("Cache-Control","private, no-store").send(result);
  }catch(e){return fail(e,reply);}
 });
 app.get<{Querystring:Query}>(endpoint+"/obligations",async(request,reply)=>{
  try{
   const s=scope(request.query),a=await actor(pool,request.headers.authorization,s),customerId=requiredId(request.query.customerId);
   const result=await withTransaction(pool,async client=>{
    await verifyScope(client,s,a,false);
    const c=await currency(client,s);
    const rows=await client.query<{id:string;sale_id:string;open_minor:string;issued_at:Date}>(`SELECT o.id,o.sale_id,o.open_minor,o.issued_at FROM customer_credit_obligations o JOIN sales s ON s.id=o.sale_id AND s.business_id=o.business_id AND s.branch_id=o.branch_id AND s.customer_id=o.customer_id
     WHERE o.business_id=$1 AND o.branch_id=$2 AND o.customer_id=$3 AND o.currency_code=$4 AND o.open_minor>0 AND s.status IN ('COMPLETED','PARTIALLY_REFUNDED') ORDER BY o.issued_at,o.id LIMIT 501`,[s.businessId,s.branchId,customerId,c]);
    if(rows.rows.length>500)throw new AdvanceRequestError("REPORT_TOO_LARGE",400,"Too many open obligations; use support-assisted review.");
    return {...s,customerId,currencyCode:c,items:rows.rows.map(r=>({obligationId:r.id,saleId:r.sale_id,openMinor:Number(r.open_minor),issuedAt:r.issued_at.toISOString()}))};
   });
   return reply.header("Cache-Control","private, no-store").send(result);
  }catch(e){return fail(e,reply);}
 });
 app.post<{Querystring:Query;Body:unknown}>(endpoint+"/allocate",async(request,reply)=>{
  try{
   const s=scope(request.query),a=await actor(pool,request.headers.authorization,s),b=object(request.body,["customerId","saleId","commandId","expectedRevision","amountMinor","note"]);
   const customerId=requiredId(b.customerId),saleId=requiredId(b.saleId),commandId=requiredId(b.commandId);
   if(typeof b.expectedRevision!=="number"||!Number.isInteger(b.expectedRevision)||b.expectedRevision<0||b.expectedRevision>=10000||
      typeof b.amountMinor!=="number"||!Number.isSafeInteger(b.amountMinor)||b.amountMinor<=0||
      typeof b.note!=="string"||!b.note.trim()||b.note.trim().length>500||/[\u0000-\u001f\u007f]/.test(b.note))
      throw new AdvanceRequestError("INVALID_ADVANCE",400,"Valid amount, current revision and allocation note required.");
   const expectedRevision=b.expectedRevision,amountMinor=b.amountMinor,note=b.note.trim();
   const result=await withTransaction(pool,async client=>{
    await verifyScope(client,s,a,true);
    const currencyCode=await currency(client,s);
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",["advance-command:"+s.businessId+":"+commandId]);
    const prior=(await client.query<Row>("SELECT * FROM customer_advance_movements WHERE business_id=$1 AND command_id=$2",[s.businessId,commandId])).rows[0];
    if(prior){
     if(prior.kind!=="ALLOCATE_TO_POSTED_SALE"||prior.branch_id!==s.branchId||prior.customer_id!==customerId||prior.actor_staff_id!==a.staffId||prior.sale_id!==saleId||prior.revision!==expectedRevision+1||Number(prior.amount_minor)!==amountMinor||prior.note!==note)throw new AdvanceRequestError("COMMAND_CONFLICT",409,"Command identity already used.");
     return {allocation:movement(prior),replayed:true};
    }
    await assertUnusedRefundCommand(client,s.businessId,commandId);
    // Returns acquire the sale row before customer and obligation locks.
    const sale=(await client.query("SELECT id FROM sales WHERE id=$1 AND business_id=$2 AND branch_id=$3 AND customer_id=$4 AND currency_code=$5 AND status IN ('COMPLETED','PARTIALLY_REFUNDED') FOR UPDATE",[saleId,s.businessId,s.branchId,customerId,currencyCode])).rows[0];
    if(!sale)throw new AdvanceRequestError("SALE_UNAVAILABLE",404,"Select a posted sale for this customer and branch.");
    if(!(await client.query("SELECT id FROM customers WHERE id=$1 AND business_id=$2 AND is_active=true FOR UPDATE",[customerId,s.businessId])).rowCount)throw new AdvanceRequestError("CUSTOMER_UNAVAILABLE",404,"Active customer required.");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",["customer-advance:"+s.businessId+":"+s.branchId+":"+customerId+":"+currencyCode]);
    const h=await history(client,s,customerId,currencyCode);
    if(h.account.revision!==expectedRevision)throw new AdvanceRequestError("REVISION_CONFLICT",409,"Refresh the customer advance balance.");
    const obligation=(await client.query<{id:string;open_minor:string}>("SELECT id,open_minor FROM customer_credit_obligations WHERE business_id=$1 AND branch_id=$2 AND customer_id=$3 AND sale_id=$4 AND currency_code=$5 FOR UPDATE",[s.businessId,s.branchId,customerId,saleId,currencyCode])).rows[0];
    const balances=(await client.query<{total:string;branch:string}>(`SELECT COALESCE(SUM(balance_delta_minor),0) AS total,COALESCE(SUM(balance_delta_minor) FILTER (WHERE branch_id=$3),0) AS branch FROM customer_account_entries WHERE business_id=$1 AND customer_id=$2 AND currency_code=$4`,[s.businessId,customerId,s.branchId,currencyCode])).rows[0]!;
    if(!obligation||!Number.isSafeInteger(Number(obligation.open_minor))||!Number.isSafeInteger(Number(balances.total))||!Number.isSafeInteger(Number(balances.branch))||amountMinor>Math.min(h.account.balanceMinor-await reservedAdvance(client,s,customerId,currencyCode),Number(obligation.open_minor),Number(balances.total),Number(balances.branch)))throw new AdvanceRequestError("INSUFFICIENT_BALANCE",409,"Amount exceeds the available advance or outstanding sale debt.");
    const id=randomUUID(),occurredAt=new Date().toISOString();
    const next=applyAdvanceCommand(h.account,{...s,customerId,currencyCode,commandId,expectedRevision,kind:"ALLOCATE_TO_POSTED_SALE",amountMinor,sourceId:id,actorStaffId:a.staffId,reason:note});
    const row=(await client.query<Row>(`INSERT INTO customer_advance_allocations(id,business_id,branch_id,customer_id,actor_staff_id,command_id,sale_id,obligation_id,revision,amount_minor,balance_after_minor,currency_code,note,occurred_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *, 'ALLOCATE_TO_POSTED_SALE' AS kind,NULL::uuid AS money_account_id`,[id,s.businessId,s.branchId,customerId,a.staffId,commandId,saleId,obligation.id,next.event.revision,amountMinor,next.account.balanceMinor,currencyCode,note,occurredAt])).rows[0]!;
    await client.query(`INSERT INTO customer_account_entries(business_id,branch_id,customer_id,currency_code,entry_type,balance_delta_minor,source_type,source_id,actor_staff_id,idempotency_key,occurred_at)
      VALUES($1,$2,$3,$4,'ADVANCE_ALLOCATION',$5,'CUSTOMER_ADVANCE_ALLOCATION',$6,$7,$8,$9)`,[s.businessId,s.branchId,customerId,currencyCode,-amountMinor,id,a.staffId,"advance-allocation:"+id,occurredAt]);
    await client.query(`INSERT INTO customer_credit_allocations(business_id,obligation_id,source_type,source_id,amount_minor,allocated_at) VALUES($1,$2,'ADVANCE_ALLOCATION',$3,$4,$5)`,[s.businessId,obligation.id,id,amountMinor,occurredAt]);
    await client.query(`INSERT INTO audit_events(business_id,branch_id,actor_staff_id,event_type,entity_type,entity_id,correlation_id,payload,occurred_at)
     VALUES($1,$2,$3,'CUSTOMER_ADVANCE_ALLOCATED','CUSTOMER_ADVANCE_ALLOCATION',$4,$5,$6::jsonb,$7)`,[s.businessId,s.branchId,a.staffId,id,commandId,JSON.stringify({customerId,saleId,obligationId:obligation.id,amountMinor,currencyCode,revision:next.event.revision}),occurredAt]);
    return {allocation:movement(row),replayed:false};
   });
   return reply.header("Cache-Control","private, no-store").code(result.replayed?200:201).send(result);
  }catch(e){return fail(e,reply);}
 });
 app.post<{Querystring:Query;Body:unknown}>(endpoint,async(request,reply)=>{
  try{
   const s=scope(request.query),a=await actor(pool,request.headers.authorization,s),b=object(request.body,["customerId","commandId","expectedRevision","amountMinor","moneyAccountId","note","cashReceived"]);
   const customerId=requiredId(b.customerId),commandId=requiredId(b.commandId),moneyAccountId=requiredId(b.moneyAccountId);
   if(typeof b.expectedRevision!=="number"||!Number.isInteger(b.expectedRevision)||b.expectedRevision<0||b.expectedRevision>=10000||
      typeof b.amountMinor!=="number"||!Number.isSafeInteger(b.amountMinor)||b.amountMinor<=0||b.cashReceived!==true||
      typeof b.note!=="string"||!b.note.trim()||b.note.trim().length>500||/[\u0000-\u001f\u007f]/.test(b.note))
      throw new AdvanceRequestError("INVALID_ADVANCE",400,"Confirm physical cash received, amount, current revision and receipt note.");
   const expectedRevision=b.expectedRevision,amountMinor=b.amountMinor,note=b.note.trim();
   const result=await withTransaction(pool,async client=>{
    await verifyScope(client,s,a,true);
    const currencyCode=await currency(client,s);
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",["advance-command:"+s.businessId+":"+commandId]);
    const prior=(await client.query<Row>("SELECT * FROM customer_advance_movements WHERE business_id=$1 AND command_id=$2",[s.businessId,commandId])).rows[0];
    if(prior){
     if(prior.kind!=="RECEIVE"||prior.branch_id!==s.branchId||prior.customer_id!==customerId||prior.actor_staff_id!==a.staffId||prior.money_account_id!==moneyAccountId||prior.revision!==expectedRevision+1||Number(prior.amount_minor)!==amountMinor||prior.note!==note)throw new AdvanceRequestError("COMMAND_CONFLICT",409,"Command identity already used.");
     return {receipt:receipt(prior),replayed:true};
    }
    await assertUnusedRefundCommand(client,s.businessId,commandId);
    if(!(await client.query("SELECT id FROM customers WHERE business_id=$1 AND id=$2 AND is_active=true FOR SHARE",[s.businessId,customerId])).rowCount)throw new AdvanceRequestError("CUSTOMER_UNAVAILABLE",404,"Active customer required.");
    await resolveMoneyAccount(client,{...s,currencyCode,method:"CASH",moneyAccountId});
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",["customer-advance:"+s.businessId+":"+s.branchId+":"+customerId+":"+currencyCode]);
    const h=await history(client,s,customerId,currencyCode);
    if(h.account.revision!==expectedRevision)throw new AdvanceRequestError("REVISION_CONFLICT",409,"Refresh the customer advance balance.");
    if(!Number.isSafeInteger(h.account.balanceMinor+amountMinor))throw new AdvanceRequestError("INVALID_ADVANCE",400,"Advance balance exceeds supported precision.");
    const id=randomUUID(),occurredAt=new Date().toISOString();
    const next=applyAdvanceCommand(h.account,{...s,customerId,currencyCode,commandId,expectedRevision,kind:"RECEIVE",amountMinor,sourceId:id,actorStaffId:a.staffId,reason:note});
    const inserted=(await client.query<Row>(`INSERT INTO customer_advance_receipts(id,business_id,branch_id,customer_id,actor_staff_id,money_account_id,command_id,revision,amount_minor,balance_after_minor,currency_code,note,occurred_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,[id,s.businessId,s.branchId,customerId,a.staffId,moneyAccountId,commandId,next.event.revision,amountMinor,next.account.balanceMinor,currencyCode,note,occurredAt])).rows[0]!;
    await recordCashbookEntry(client,{...s,currencyCode,method:"CASH",moneyAccountId,amountDeltaMinor:amountMinor,entryType:"CUSTOMER_ADVANCE_RECEIPT",sourceType:"CUSTOMER_ADVANCE_RECEIPT",sourceId:id,actorStaffId:a.staffId,idempotencyKey:"customer-advance:"+id,occurredAt});
    await client.query(`INSERT INTO audit_events(business_id,branch_id,actor_staff_id,event_type,entity_type,entity_id,correlation_id,payload,occurred_at)
     VALUES($1,$2,$3,'CUSTOMER_ADVANCE_RECEIVED','CUSTOMER_ADVANCE_RECEIPT',$4,$5,$6::jsonb,$7)`,[s.businessId,s.branchId,a.staffId,id,commandId,JSON.stringify({customerId,amountMinor,currencyCode,revision:next.event.revision,method:"CASH"}),occurredAt]);
    return {receipt:receipt(inserted),replayed:false};
   });
   return reply.header("Cache-Control","private, no-store").code(result.replayed?200:201).send(result);
  }catch(e){return fail(e,reply);}
 });
}
