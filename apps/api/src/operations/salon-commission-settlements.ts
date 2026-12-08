import type { FastifyInstance, FastifyReply } from "fastify";
import {randomUUID} from "node:crypto";
import {commissionSettlementReview} from "@tradeos/domain";
import {applyCashbookMutation,CashbookError} from "../commerce/cashbook.js";
import { requireBusinessRole, type BusinessAccess, type BusinessRole } from "../auth/authorization.js";
import { authenticateAccessToken, AuthError } from "../auth/security.js";
import { withTransaction, type DatabaseClient, type DatabasePool } from "../db.js";

const roles: readonly BusinessRole[] = ["OWNER", "ADMIN"];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Scope = { businessId: string; branchId: string };
type Query = { businessId?: string; branchId?: string; from?: string; to?: string };
type Actor = BusinessAccess & { staffId: string };
class CommissionError extends Error {
  readonly code: string; readonly statusCode: number;
  constructor(code: string, statusCode: number, message: string) { super(message); this.code=code; this.statusCode=statusCode; }
}
function requiredId(value: unknown): string {
  if (typeof value !== "string" || !uuid.test(value)) throw new CommissionError("INVALID_SCOPE",400,"Valid identifiers are required.");
  return value.toLowerCase();
}
function scope(query: Query): Scope {
  return { businessId: requiredId(query.businessId), branchId: requiredId(query.branchId) };
}
function object(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) {
    throw new CommissionError("INVALID_COMMISSION",400,"Unexpected commission fields.");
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
  if (!branch.rowCount) throw new CommissionError("BRANCH_NOT_FOUND",404,"Active branch not found.");
  const membership = await client.query(`SELECT m.id FROM business_memberships m JOIN staff st ON st.id=m.staff_id AND st.business_id=m.business_id
    JOIN businesses b ON b.id=m.business_id
    WHERE m.id=$1 AND m.business_id=$2 AND m.staff_id=$3 AND m.status='ACTIVE'
    AND m.role IN ('OWNER','ADMIN') AND st.is_active=true AND b.status='ACTIVE' AND b.business_type='SALON_BARBER' FOR SHARE OF m,st,b`,
    [a.membershipId,s.businessId,a.staffId]);
  if (!membership.rowCount) throw new AuthError("Business access is unavailable.",403,"BUSINESS_ACCESS_DENIED");
}
type Evidence={business_id:string;branch_id:string;sale_line_id:string;sale_id:string;revision:number;staff_id:string;rate_bps:number;currency_code:string;completed_at:Date;service_label:string;retained_net_minor:string;collected:boolean};
type Settlement={id:string;business_id:string;branch_id:string;sale_line_id:string;sale_id:string;attribution_revision:number;staff_id:string;approved_by_staff_id:string;currency_code:string;retained_net_minor:string;rate_bps:number;amount_minor:string;note:string;approved_at:Date;state:"APPROVED"|"PAY"|"CANCEL";decision_staff_id:string|null;decision_command_id:string|null;money_account_id:string|null;expense_id:string|null;decision_note:string|null;decided_at:Date|null};
function minor(v:unknown){const n=Number(v);if(!Number.isSafeInteger(n)||n<0)throw new CommissionError("INVALID_EVIDENCE",409,"Commission amount could not be verified.");return n;}
function note(v:unknown){if(typeof v!=="string"||!v.trim()||v.trim().length>500||/[\u0000-\u001f\u007f]/.test(v))throw new CommissionError("INVALID_COMMISSION",400,"A reason is required.");return v.trim();}
function utc(v:unknown){if(typeof v!=="string"||!Number.isFinite(Date.parse(v))||new Date(Date.parse(v)).toISOString()!==v)throw new CommissionError("INVALID_RANGE",400,"Explicit UTC interval required.");return v;}
function view(r:Settlement){return {settlementId:r.id,businessId:r.business_id,branchId:r.branch_id,saleLineId:r.sale_line_id,saleId:r.sale_id,attributionRevision:r.attribution_revision,staffId:r.staff_id,approvedBy:r.approved_by_staff_id,currencyCode:r.currency_code,retainedNetMinor:minor(r.retained_net_minor),rateBps:r.rate_bps,amountMinor:minor(r.amount_minor),note:r.note,approvedAt:r.approved_at.toISOString(),state:r.state,decisionStaffId:r.decision_staff_id,decisionCommandId:r.decision_command_id,moneyAccountId:r.money_account_id,expenseId:r.expense_id,decisionNote:r.decision_note,decidedAt:r.decided_at?.toISOString()??null};}
function review(e:Evidence,r?:Settlement){
 const retainedNetMinor=minor(e.retained_net_minor),approvedMinor=r&&r.state!=="CANCEL"?minor(r.amount_minor):0,paidMinor=r?.state==="PAY"?minor(r.amount_minor):0;
 return {...commissionSettlementReview({retainedNetMinor,rateBps:e.rate_bps,approvedMinor,paidMinor,collected:e.collected}),retainedNetMinor,approvedMinor,paidMinor,collected:e.collected};
}
async function settlement(c:DatabaseClient,s:Scope,id:string){const r=(await c.query<Settlement>("SELECT * FROM salon_commission_settlement_status WHERE business_id=$1 AND branch_id=$2 AND id=$3",[s.businessId,s.branchId,id])).rows[0];if(!r)throw new CommissionError("SETTLEMENT_NOT_FOUND",404,"Commission approval unavailable.");return r;}
async function evidence(c:DatabaseClient,s:Scope,lineId:string,lock=false){
 if(lock){
  const l=(await c.query<{sale_id:string}>("SELECT l.sale_id FROM sale_lines l JOIN sales s ON s.id=l.sale_id AND s.business_id=l.business_id WHERE l.id=$1 AND s.business_id=$2 AND s.branch_id=$3 FOR UPDATE OF s",[lineId,s.businessId,s.branchId])).rows[0];
  if(!l)throw new CommissionError("SOURCE_UNAVAILABLE",404,"Service unavailable.");
  await c.query("SELECT id FROM sale_lines WHERE id=$1 FOR UPDATE",[lineId]);
 }
 const e=(await c.query<Evidence>("SELECT * FROM salon_current_commission_evidence WHERE business_id=$1 AND branch_id=$2 AND sale_line_id=$3",[s.businessId,s.branchId,lineId])).rows[0];
 if(!e)throw new CommissionError("SOURCE_UNAVAILABLE",404,"Attributed service unavailable.");return e;
}
function fail(e:unknown,reply:FastifyReply){
 if(e instanceof CommissionError||e instanceof AuthError)return reply.code(e.statusCode).send({error:e.code,message:e.message});
 if(e instanceof CashbookError)return reply.code(409).send({error:e.code,message:e.message});
 const pg=e as {code?:string}|null;if(pg?.code==="23505"||pg?.code==="23514")return reply.code(409).send({error:"SETTLEMENT_CONFLICT",message:"Commission evidence changed; refresh and review."});throw e;
}
async function lock(c:DatabaseClient,s:Scope,id:string){await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",["salon-commission:"+s.businessId+":"+id]);}
async function audit(c:DatabaseClient,s:Scope,a:Actor,id:string,command:string,event:string,payload:object){await c.query(`INSERT INTO audit_events(business_id,branch_id,actor_staff_id,event_type,entity_type,entity_id,correlation_id,payload) VALUES($1,$2,$3,$4,'SALON_COMMISSION',$5,$6,$7::jsonb)`,[s.businessId,s.branchId,a.staffId,event,id,command,JSON.stringify(payload)]);}
export function registerSalonSettlementRoutes(app:FastifyInstance,pool:DatabasePool){
 const endpoint="/v1/salon/commission-settlements";
 app.get<{Querystring:Query}>(endpoint,async(request,reply)=>{
  try{const s=scope(request.query),a=await actor(pool,request.headers.authorization,s),from=utc(request.query.from),to=utc(request.query.to);
   if(Date.parse(to)<=Date.parse(from)||Date.parse(to)-Date.parse(from)>31*86400000)throw new CommissionError("INVALID_RANGE",400,"Choose a calendar interval of up to 31 days.");
   const result=await withTransaction(pool,async c=>{await verifyScope(c,s,a,false);
    const rows=await c.query<Evidence>("SELECT * FROM salon_current_commission_evidence WHERE business_id=$1 AND branch_id=$2 AND completed_at>=$3 AND completed_at<$4 ORDER BY completed_at,sale_line_id LIMIT 501",[s.businessId,s.branchId,from,to]);
    if(rows.rows.length>500)throw new CommissionError("REPORT_TOO_LARGE",400,"Choose a shorter interval.");
    const settled=await c.query<Settlement>("SELECT * FROM salon_commission_settlement_status WHERE business_id=$1 AND branch_id=$2 AND sale_line_id=ANY($3::uuid[]) AND state IN ('APPROVED','PAY')",[s.businessId,s.branchId,rows.rows.map(x=>x.sale_line_id)]);
    const items=rows.rows.map(e=>{const r=settled.rows.find(x=>x.sale_line_id===e.sale_line_id);return {saleLineId:e.sale_line_id,saleId:e.sale_id,staffId:e.staff_id,serviceLabel:e.service_label,completedAt:e.completed_at.toISOString(),attributionRevision:e.revision,rateBps:e.rate_bps,currencyCode:e.currency_code,...review(e,r),settlement:r?view(r):null};});
    const history=await c.query<Settlement>("SELECT * FROM salon_commission_settlement_status WHERE business_id=$1 AND branch_id=$2 AND sale_line_id=ANY($3::uuid[]) ORDER BY approved_at DESC,id LIMIT 101",[s.businessId,s.branchId,rows.rows.map(x=>x.sale_line_id)]);
    return {...s,from,to,items,history:history.rows.slice(0,100).map(view),hasOlderHistory:history.rows.length>100};
   });return reply.header("Cache-Control","private, no-store").send(result);
  }catch(e){return fail(e,reply);}
 });
 app.post<{Querystring:Query;Body:unknown}>(endpoint,async(request,reply)=>{
  try{const s=scope(request.query),a=await actor(pool,request.headers.authorization,s),b=object(request.body,["settlementId","saleLineId","attributionRevision","expectedAmountMinor","expectedRetainedMinor","note"]),id=requiredId(b.settlementId),lineId=requiredId(b.saleLineId),reason=note(b.note);
   if(typeof b.attributionRevision!=="number"||!Number.isInteger(b.attributionRevision)||b.attributionRevision<1||b.attributionRevision>1000||typeof b.expectedAmountMinor!=="number"||!Number.isSafeInteger(b.expectedAmountMinor)||b.expectedAmountMinor<=0||typeof b.expectedRetainedMinor!=="number"||!Number.isSafeInteger(b.expectedRetainedMinor)||b.expectedRetainedMinor<=0)throw new CommissionError("INVALID_COMMISSION",400,"Confirm current commission and attribution revision.");
   const result=await withTransaction(pool,async c=>{await verifyScope(c,s,a,true);await lock(c,s,id);
    const prior=(await c.query<Settlement>("SELECT * FROM salon_commission_settlement_status WHERE business_id=$1 AND branch_id=$2 AND id=$3",[s.businessId,s.branchId,id])).rows[0];
    if(prior){if(prior.sale_line_id!==lineId||prior.approved_by_staff_id!==a.staffId||prior.attribution_revision!==b.attributionRevision||minor(prior.amount_minor)!==b.expectedAmountMinor||minor(prior.retained_net_minor)!==b.expectedRetainedMinor||prior.note!==reason)throw new CommissionError("COMMAND_CONFLICT",409,"Approval identity already used.");return {settlement:view(prior),replayed:true};}
    const e=await evidence(c,s,lineId,true),r=review(e);
    if(e.staff_id===a.staffId)throw new CommissionError("INDEPENDENT_APPROVAL_REQUIRED",409,"Another authorized staff member must approve your own commission.");
    if(!e.collected||e.revision!==b.attributionRevision||r.currentMinor!==b.expectedAmountMinor||r.retainedNetMinor!==b.expectedRetainedMinor||!r.currentMinor)throw new CommissionError("SETTLEMENT_CONFLICT",409,"Collected service evidence changed or remains unpaid.");
    if((await c.query("SELECT 1 FROM salon_commission_settlement_status WHERE sale_line_id=$1 AND state IN ('APPROVED','PAY')",[lineId])).rowCount)throw new CommissionError("SETTLEMENT_CONFLICT",409,"Service already approved or paid.");
    await c.query("INSERT INTO salon_commission_approvals(id,business_id,branch_id,sale_line_id,sale_id,attribution_revision,staff_id,approved_by_staff_id,currency_code,retained_net_minor,rate_bps,amount_minor,note,approved_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,now())",[id,s.businessId,s.branchId,lineId,e.sale_id,e.revision,e.staff_id,a.staffId,e.currency_code,r.retainedNetMinor,e.rate_bps,r.currentMinor,reason]);
    await audit(c,s,a,id,id,"SALON_COMMISSION_APPROVED",{saleLineId:lineId,staffId:e.staff_id,amountMinor:r.currentMinor});return {settlement:view(await settlement(c,s,id)),replayed:false};
   });return reply.header("Cache-Control","private, no-store").code(result.replayed?200:201).send(result);
  }catch(e){return fail(e,reply);}
 });
 app.post<{Querystring:Query;Params:{settlementId:string};Body:unknown}>(endpoint+"/:settlementId/decision",async(request,reply)=>{
  try{const s=scope(request.query),a=await actor(pool,request.headers.authorization,s),id=requiredId(request.params.settlementId),b=object(request.body,["commandId","action","moneyAccountId","note","physicalConfirmed"]),command=requiredId(b.commandId),reason=note(b.note);
   if(b.action!=="PAY"&&b.action!=="CANCEL")throw new CommissionError("INVALID_COMMISSION",400,"Choose payout or cancellation.");
   const action=b.action,moneyAccountId=action==="PAY"?requiredId(b.moneyAccountId):null;
   if(action==="PAY"?b.physicalConfirmed!==true:b.moneyAccountId!==null||b.physicalConfirmed!==undefined)throw new CommissionError("INVALID_COMMISSION",400,"Confirm the actual approved cash handover.");
   const result=await withTransaction(pool,async c=>{await verifyScope(c,s,a,true);await lock(c,s,command);
    const prior=(await c.query<Settlement>("SELECT * FROM salon_commission_settlement_status WHERE business_id=$1 AND decision_command_id=$2",[s.businessId,command])).rows[0];
    if(prior){if(prior.id!==id||prior.branch_id!==s.branchId||prior.state!==action||prior.decision_staff_id!==a.staffId||prior.money_account_id!==moneyAccountId||prior.decision_note!==reason)throw new CommissionError("COMMAND_CONFLICT",409,"Settlement decision identity already used.");return {settlement:view(prior),replayed:true};}
    const initial=await settlement(c,s,id);const e=await evidence(c,s,initial.sale_line_id,true);
    await c.query("SELECT id FROM salon_commission_approvals WHERE id=$1 FOR UPDATE",[id]);const r=await settlement(c,s,id);
    if(r.state!=="APPROVED")throw new CommissionError("SETTLEMENT_CONFLICT",409,"Commission is already resolved.");
    const at=new Date().toISOString();let expenseId:string|null=null;
    if(action==="PAY"){
     const v=review(e,r);if(!v.payable||e.revision!==r.attribution_revision||e.staff_id!==r.staff_id||e.rate_bps!==r.rate_bps||v.retainedNetMinor!==minor(r.retained_net_minor)||e.currency_code!==r.currency_code)throw new CommissionError("SETTLEMENT_CONFLICT",409,"Earning changed. Cancel and review before payout.");
     if(a.staffId===r.approved_by_staff_id)throw new CommissionError("INDEPENDENT_APPROVAL_REQUIRED",409,"Another authorized actor must record the physical payout.");
     const account=(await c.query("SELECT id FROM money_accounts WHERE business_id=$1 AND id=$2 AND active AND method='CASH' AND currency_code=$3 AND (branch_id IS NULL OR branch_id=$4) FOR UPDATE",[s.businessId,moneyAccountId,r.currency_code,s.branchId])).rows[0];
     if(!account)throw new CommissionError("CASH_ACCOUNT_UNAVAILABLE",409,"Selected cash account unavailable.");
     const balance=Number((await c.query("SELECT COALESCE(sum(amount_delta_minor),0) AS balance FROM cashbook_entries WHERE business_id=$1 AND money_account_id=$2",[s.businessId,moneyAccountId])).rows[0]?.balance);
     if(!Number.isSafeInteger(balance)||balance<minor(r.amount_minor))throw new CommissionError("INSUFFICIENT_CASH",409,"Recorded cash balance is insufficient.");
     const category=(await c.query<{id:string}>("SELECT id FROM expense_categories WHERE business_id=$1 AND name='Wages & Staff' AND is_active FOR SHARE",[s.businessId])).rows[0]?.id;
     if(!category)throw new CommissionError("CATEGORY_UNAVAILABLE",409,"Active staff expense category required.");
     const expense=await applyCashbookMutation(pool,{...s,clientMutationId:"salon-commission:"+command,occurredAt:at},{categoryId:category,amountMinor:minor(r.amount_minor),method:"CASH",moneyAccountId:moneyAccountId!,currencyCode:r.currency_code,description:"Approved service commission "+id,actorStaffId:a.staffId},false,c);
     if(expense.idempotentReplay)throw new CommissionError("COMMAND_CONFLICT",409,"Expense command already used.");
     expenseId=expense.id;
    }
    await c.query("INSERT INTO salon_commission_decisions(id,business_id,branch_id,approval_id,actor_staff_id,command_id,action,money_account_id,expense_id,note,occurred_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",[randomUUID(),s.businessId,s.branchId,id,a.staffId,command,action,moneyAccountId,expenseId,reason,at]);
    await audit(c,s,a,id,command,"SALON_COMMISSION_"+action,{amountMinor:minor(r.amount_minor),expenseId});return {settlement:view(await settlement(c,s,id)),replayed:false};
   });return reply.header("Cache-Control","private, no-store").code(result.replayed?200:201).send(result);
  }catch(e){return fail(e,reply);}
 });
}
