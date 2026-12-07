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
type Row={id:string;business_id:string;branch_id:string;customer_id:string;actor_staff_id:string;money_account_id:string;command_id:string;revision:number;amount_minor:string;balance_after_minor:string;currency_code:string;note:string;occurred_at:Date};
function event(r:Row):AdvanceEvent{return {businessId:r.business_id,branchId:r.branch_id,customerId:r.customer_id,currencyCode:r.currency_code,commandId:r.command_id,actorStaffId:r.actor_staff_id,expectedRevision:r.revision-1,kind:"RECEIVE",amountMinor:Number(r.amount_minor),sourceId:r.id,reason:r.note,revision:r.revision,liabilityDeltaMinor:Number(r.amount_minor),balanceAfterMinor:Number(r.balance_after_minor)};}
function receipt(r:Row){return {...event(r),method:"CASH",moneyAccountId:r.money_account_id,occurredAt:r.occurred_at.toISOString(),evidence:"MANUAL_CASH_ATTESTATION",salesRevenueMinor:0};}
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
 const rows=await client.query<Row>("SELECT * FROM customer_advance_receipts WHERE business_id=$1 AND branch_id=$2 AND customer_id=$3 AND currency_code=$4 ORDER BY revision LIMIT 10001",[s.businessId,s.branchId,customerId,currencyCode]);
 return {account:restoreAdvanceAccount({...s,customerId,currencyCode},rows.rows.map(event)),rows:rows.rows};
}
export function registerCustomerAdvanceRoutes(app:FastifyInstance,pool:DatabasePool){
 const endpoint="/v1/customers/advances";
 app.get<{Querystring:Query}>(endpoint,async(request,reply)=>{
  try{
   const s=scope(request.query),a=await actor(pool,request.headers.authorization,s),customerId=requiredId(request.query.customerId);
   const result=await withTransaction(pool,async client=>{
    await verifyScope(client,s,a,false);
    const c=await currency(client,s);
    if(!(await client.query("SELECT id FROM customers WHERE business_id=$1 AND id=$2",[s.businessId,customerId])).rowCount)throw new AdvanceRequestError("CUSTOMER_NOT_FOUND",404,"Customer not found.");
    const h=await history(client,s,customerId,c);
    return {...s,customerId,currencyCode:c,revision:h.account.revision,balanceMinor:h.account.balanceMinor,receivedMinor:h.account.receivedMinor,receipts:h.rows.slice(-100).reverse().map(receipt),hasOlderReceipts:h.rows.length>100};
   });
   return reply.header("Cache-Control","private, no-store").send(result);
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
    const prior=(await client.query<Row>("SELECT * FROM customer_advance_receipts WHERE business_id=$1 AND command_id=$2",[s.businessId,commandId])).rows[0];
    if(prior){
     if(prior.branch_id!==s.branchId||prior.customer_id!==customerId||prior.actor_staff_id!==a.staffId||prior.money_account_id!==moneyAccountId||prior.revision!==expectedRevision+1||Number(prior.amount_minor)!==amountMinor||prior.note!==note)throw new AdvanceRequestError("COMMAND_CONFLICT",409,"Command identity already used.");
     return {receipt:receipt(prior),replayed:true};
    }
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
