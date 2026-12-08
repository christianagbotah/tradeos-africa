import type { FastifyInstance, FastifyReply } from "fastify";
import {randomUUID} from "node:crypto";
import {reviewTipCustody} from "@tradeos/domain";
import {recordCashbookEntry,CashbookError} from "../commerce/cashbook.js";
import { requireBusinessRole, type BusinessAccess, type BusinessRole } from "../auth/authorization.js";
import { authenticateAccessToken, AuthError } from "../auth/security.js";
import { withTransaction, type DatabaseClient, type DatabasePool } from "../db.js";

const roles: readonly BusinessRole[] = ["OWNER", "ADMIN"];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Scope = { businessId: string; branchId: string };
type Query = { businessId?: string; branchId?: string; from?: string; to?: string };
type Actor = BusinessAccess & { staffId: string };
class TipError extends Error {
  readonly code: string; readonly statusCode: number;
  constructor(code: string, statusCode: number, message: string) { super(message); this.code=code; this.statusCode=statusCode; }
}
function requiredId(value: unknown): string {
  if (typeof value !== "string" || !uuid.test(value)) throw new TipError("INVALID_SCOPE",400,"Valid identifiers are required.");
  return value.toLowerCase();
}
function scope(query: Query): Scope {
  return { businessId: requiredId(query.businessId), branchId: requiredId(query.branchId) };
}
function object(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) {
    throw new TipError("INVALID_TIP",400,"Unexpected tip fields.");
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
  const branch = await client.query("SELECT id FROM branches WHERE business_id=$1 AND id=$2 AND is_active=true " + "FOR SHARE",[s.businessId,s.branchId]);
  if (!branch.rowCount) throw new TipError("BRANCH_NOT_FOUND",404,"Active branch not found.");
  const membership = await client.query(`SELECT m.id FROM business_memberships m JOIN staff st ON st.id=m.staff_id AND st.business_id=m.business_id
    JOIN businesses b ON b.id=m.business_id
    WHERE m.id=$1 AND m.business_id=$2 AND m.staff_id=$3 AND m.status='ACTIVE'
    AND m.role IN ('OWNER','ADMIN') AND st.is_active=true AND b.status='ACTIVE' AND b.business_type='SALON_BARBER' FOR SHARE OF m,st,b`,
    [a.membershipId,s.businessId,a.staffId]);
  if (!membership.rowCount) throw new AuthError("Business access is unavailable.",403,"BUSINESS_ACCESS_DENIED");
}
type Row={id:string;business_id:string;branch_id:string;booking_id:string;staff_id:string;actor_staff_id:string;money_account_id:string;command_id:string;currency_code:string;amount_minor:string;note:string;occurred_at:Date;payout_id:string|null;payout_actor_staff_id:string|null;payout_command_id:string|null;payout_note:string|null;paid_at:Date|null};
function minor(v:unknown){const n=Number(v);if(!Number.isSafeInteger(n)||n<0)throw new TipError("INVALID_EVIDENCE",409,"Tip amount could not be verified.");return n;}
function note(v:unknown){if(typeof v!=="string"||!v.trim()||v.trim().length>500||/[\u0000-\u001f\u007f]/.test(v))throw new TipError("INVALID_TIP",400,"A note is required.");return v.trim();}
function view(r:Row){return {receiptId:r.id,businessId:r.business_id,branchId:r.branch_id,bookingId:r.booking_id,staffId:r.staff_id,actorStaffId:r.actor_staff_id,moneyAccountId:r.money_account_id,commandId:r.command_id,currencyCode:r.currency_code,amountMinor:minor(r.amount_minor),note:r.note,occurredAt:r.occurred_at.toISOString(),payoutId:r.payout_id,payoutActorStaffId:r.payout_actor_staff_id,payoutCommandId:r.payout_command_id,payoutNote:r.payout_note,paidAt:r.paid_at?.toISOString()??null};}
async function find(c:DatabaseClient,s:Scope,id:string){const r=(await c.query<Row>("SELECT * FROM salon_tip_status WHERE business_id=$1 AND branch_id=$2 AND id=$3",[s.businessId,s.branchId,id])).rows[0];if(!r)throw new TipError("RECEIPT_UNAVAILABLE",404,"Tip receipt unavailable.");return r;}
function fail(e:unknown,reply:FastifyReply){if(e instanceof TipError||e instanceof AuthError)return reply.code(e.statusCode).send({error:e.code,message:e.message});if(e instanceof CashbookError)return reply.code(409).send({error:e.code,message:e.message});const pg=e as {code?:string}|null;if(pg?.code==="23505"||pg?.code==="23514")return reply.code(409).send({error:"TIP_CONFLICT",message:"Tip custody evidence changed; refresh and review."});throw e;}
async function lock(c:DatabaseClient,s:Scope,command:string){await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",["salon-tip-command:"+s.businessId+":"+command]);}
async function cash(c:DatabaseClient,s:Scope,currency:string,id:string){if(!(await c.query("SELECT id FROM money_accounts WHERE business_id=$1 AND id=$2 AND active AND method='CASH' AND currency_code=$3 AND (branch_id IS NULL OR branch_id=$4) FOR UPDATE",[s.businessId,id,currency,s.branchId])).rowCount)throw new TipError("CASH_ACCOUNT_UNAVAILABLE",409,"Original active cash account required.");}
async function audit(c:DatabaseClient,s:Scope,a:Actor,id:string,command:string,event:string,payload:object){await c.query(`INSERT INTO audit_events(business_id,branch_id,actor_staff_id,event_type,entity_type,entity_id,correlation_id,payload) VALUES($1,$2,$3,$4,'SALON_TIP',$5,$6,$7::jsonb)`,[s.businessId,s.branchId,a.staffId,event,id,command,JSON.stringify(payload)]);}
export function registerSalonTipRoutes(app:FastifyInstance,pool:DatabasePool){
 const endpoint="/v1/salon/tips";
 app.get<{Querystring:Query}>(endpoint,async(request,reply)=>{
  try{const s=scope(request.query),a=await actor(pool,request.headers.authorization,s);
   const result=await withTransaction(pool,async c=>{await verifyScope(c,s,a,false);
    // Serialize the read with all branch tip writes for a coherent balance.
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",["salon-tip-branch:"+s.businessId+":"+s.branchId]);
    const totals=await c.query<{staff_id:string;currency_code:string;received:string;paid:string}>(`SELECT staff_id,currency_code,SUM(amount_minor) AS received,COALESCE(SUM(amount_minor) FILTER(WHERE payout_id IS NOT NULL),0) AS paid FROM salon_tip_status WHERE business_id=$1 AND branch_id=$2 GROUP BY staff_id,currency_code ORDER BY staff_id LIMIT 501`,[s.businessId,s.branchId]);
    const rows=await c.query<Row>("SELECT * FROM salon_tip_status WHERE business_id=$1 AND branch_id=$2 ORDER BY (payout_id IS NULL) DESC,occurred_at DESC,id LIMIT 101",[s.businessId,s.branchId]);
    if(totals.rows.length>500||rows.rows.length>100&&rows.rows[100]!.payout_id===null)throw new TipError("REPORT_TOO_LARGE",409,"Too many open tips for this workspace.");
    return {...s,totals:totals.rows.map(r=>({staffId:r.staff_id,currencyCode:r.currency_code,...reviewTipCustody(minor(r.received),minor(r.paid))})),receipts:rows.rows.slice(0,100).map(view),hasMore:rows.rows.length>100};
   });return reply.header("Cache-Control","private, no-store").send(result);
  }catch(e){return fail(e,reply);}
 });
 app.post<{Querystring:Query;Body:unknown}>(endpoint,async(request,reply)=>{
  try{const s=scope(request.query),a=await actor(pool,request.headers.authorization,s),b=object(request.body,["commandId","bookingId","moneyAccountId","amountMinor","note","physicalConfirmed"]),command=requiredId(b.commandId),bookingId=requiredId(b.bookingId),account=requiredId(b.moneyAccountId),reason=note(b.note);
   if(typeof b.amountMinor!=="number"||!Number.isSafeInteger(b.amountMinor)||b.amountMinor<=0||b.physicalConfirmed!==true)throw new TipError("INVALID_TIP",400,"Confirm the separate physical cash tip received.");
   const amount=b.amountMinor;
   const result=await withTransaction(pool,async c=>{await verifyScope(c,s,a,true);await lock(c,s,command);
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",["salon-tip-branch:"+s.businessId+":"+s.branchId]);
    const prior=(await c.query<Row>("SELECT * FROM salon_tip_status WHERE business_id=$1 AND command_id=$2",[s.businessId,command])).rows[0];
    if(prior){if(prior.branch_id!==s.branchId||prior.booking_id!==bookingId||prior.actor_staff_id!==a.staffId||prior.money_account_id!==account||minor(prior.amount_minor)!==amount||prior.note!==reason)throw new TipError("COMMAND_CONFLICT",409,"Tip command already used.");return {receipt:view(prior),replayed:true};}
    if((await c.query("SELECT 1 FROM salon_tip_payouts WHERE business_id=$1 AND command_id=$2",[s.businessId,command])).rowCount)throw new TipError("COMMAND_CONFLICT",409,"Tip command already used.");
    if(Number((await c.query("SELECT count(*) FROM salon_tip_status WHERE business_id=$1 AND branch_id=$2 AND payout_id IS NULL",[s.businessId,s.branchId])).rows[0]?.count)>=100)throw new TipError("REPORT_TOO_LARGE",409,"Pay existing held tips before recording more.");
    const booking=(await c.query<{staff_id:string;currency_code:string}>(`SELECT b.staff_id,bu.currency_code FROM salon_bookings b JOIN businesses bu ON bu.id=b.business_id JOIN staff st ON st.id=b.staff_id AND st.business_id=b.business_id WHERE b.id=$1 AND b.business_id=$2 AND b.branch_id=$3 AND b.state='COMPLETED' AND st.is_active FOR SHARE OF b,st`,[bookingId,s.businessId,s.branchId])).rows[0];
    if(!booking)throw new TipError("BOOKING_UNAVAILABLE",404,"Completed appointment with active worker required.");
    await cash(c,s,booking.currency_code,account);
    const id=randomUUID(),at=new Date().toISOString();
    await c.query("INSERT INTO salon_tip_receipts(id,business_id,branch_id,booking_id,staff_id,actor_staff_id,money_account_id,command_id,currency_code,amount_minor,note,occurred_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",[id,s.businessId,s.branchId,bookingId,booking.staff_id,a.staffId,account,command,booking.currency_code,amount,reason,at]);
    await recordCashbookEntry(c,{...s,currencyCode:booking.currency_code,method:"CASH",moneyAccountId:account,amountDeltaMinor:amount,entryType:"SALON_TIP_RECEIPT",sourceType:"SALON_TIP_RECEIPT",sourceId:id,actorStaffId:a.staffId,idempotencyKey:"salon-tip:"+id,occurredAt:at});
    await audit(c,s,a,id,command,"SALON_TIP_RECEIVED",{bookingId,staffId:booking.staff_id,amountMinor:amount});return {receipt:view(await find(c,s,id)),replayed:false};
   });return reply.header("Cache-Control","private, no-store").code(result.replayed?200:201).send(result);
  }catch(e){return fail(e,reply);}
 });
 app.post<{Querystring:Query;Params:{receiptId:string};Body:unknown}>(endpoint+"/:receiptId/pay",async(request,reply)=>{
  try{const s=scope(request.query),a=await actor(pool,request.headers.authorization,s),id=requiredId(request.params.receiptId),b=object(request.body,["commandId","expectedAmountMinor","note","physicalConfirmed"]),command=requiredId(b.commandId),reason=note(b.note);
   if(typeof b.expectedAmountMinor!=="number"||!Number.isSafeInteger(b.expectedAmountMinor)||b.expectedAmountMinor<=0||b.physicalConfirmed!==true)throw new TipError("INVALID_TIP",400,"Confirm the exact physical cash tip handed to the worker.");
   const result=await withTransaction(pool,async c=>{await verifyScope(c,s,a,true);await lock(c,s,command);
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",["salon-tip-branch:"+s.businessId+":"+s.branchId]);
    const prior=(await c.query<Row>("SELECT * FROM salon_tip_status WHERE business_id=$1 AND payout_command_id=$2",[s.businessId,command])).rows[0];
    if(prior){if(prior.id!==id||prior.branch_id!==s.branchId||prior.payout_actor_staff_id!==a.staffId||minor(prior.amount_minor)!==b.expectedAmountMinor||prior.payout_note!==reason)throw new TipError("COMMAND_CONFLICT",409,"Tip payout command already used.");return {receipt:view(prior),replayed:true};}
    if((await c.query("SELECT 1 FROM salon_tip_receipts WHERE business_id=$1 AND command_id=$2",[s.businessId,command])).rowCount)throw new TipError("COMMAND_CONFLICT",409,"Tip command already used.");
    await c.query("SELECT id FROM salon_tip_receipts WHERE business_id=$1 AND branch_id=$2 AND id=$3 FOR UPDATE",[s.businessId,s.branchId,id]);
    const r=await find(c,s,id),amount=minor(r.amount_minor);
    if(r.payout_id||amount!==b.expectedAmountMinor)throw new TipError("TIP_CONFLICT",409,"Tip is paid or amount changed.");
    if(r.staff_id===a.staffId)throw new TipError("INDEPENDENT_ACTOR_REQUIRED",409,"Another authorized actor must record your own tip payout.");
    await cash(c,s,r.currency_code,r.money_account_id);
    const balance=Number((await c.query("SELECT COALESCE(SUM(amount_delta_minor),0) AS balance FROM cashbook_entries WHERE business_id=$1 AND money_account_id=$2",[s.businessId,r.money_account_id])).rows[0]?.balance);
    if(!Number.isSafeInteger(balance)||balance<amount)throw new TipError("INSUFFICIENT_CASH",409,"Original cash account balance is insufficient.");
    const payout=randomUUID(),at=new Date().toISOString();
    await c.query("INSERT INTO salon_tip_payouts(id,business_id,branch_id,receipt_id,actor_staff_id,command_id,note,occurred_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",[payout,s.businessId,s.branchId,id,a.staffId,command,reason,at]);
    await recordCashbookEntry(c,{...s,currencyCode:r.currency_code,method:"CASH",moneyAccountId:r.money_account_id,amountDeltaMinor:-amount,entryType:"SALON_TIP_PAYOUT",sourceType:"SALON_TIP_PAYOUT",sourceId:payout,actorStaffId:a.staffId,idempotencyKey:"salon-tip:"+payout,occurredAt:at});
    await audit(c,s,a,id,command,"SALON_TIP_PAID",{staffId:r.staff_id,amountMinor:amount,payoutId:payout});return {receipt:view(await find(c,s,id)),replayed:false};
   });return reply.header("Cache-Control","private, no-store").code(result.replayed?200:201).send(result);
  }catch(e){return fail(e,reply);}
 });
}
