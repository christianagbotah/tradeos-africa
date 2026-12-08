import type { FastifyInstance, FastifyReply } from "fastify";
import {randomUUID} from "node:crypto";
import {reviewContainerHandover,applyContainerCount,type ContainerKind,type ContainerBalance} from "@tradeos/domain";
import { requireBusinessRole, type BusinessAccess, type BusinessRole } from "../auth/authorization.js";
import { authenticateAccessToken, AuthError } from "../auth/security.js";
import { withTransaction, type DatabaseClient, type DatabasePool } from "../db.js";

const roles: readonly BusinessRole[] = ["OWNER", "ADMIN", "MANAGER"];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Scope = { businessId: string; branchId: string };
type Query = { businessId?: string; branchId?: string; from?: string; to?: string };
type Actor = BusinessAccess & { staffId: string };
class ContainerError extends Error {
  readonly code: string; readonly statusCode: number;
  constructor(code: string, statusCode: number, message: string) { super(message); this.code=code; this.statusCode=statusCode; }
}
function requiredId(value: unknown): string {
  if (typeof value !== "string" || !uuid.test(value)) throw new ContainerError("INVALID_SCOPE",400,"Valid identifiers are required.");
  return value.toLowerCase();
}
function scope(query: Query): Scope {
  return { businessId: requiredId(query.businessId), branchId: requiredId(query.branchId) };
}
function object(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) {
    throw new ContainerError("INVALID_CONTAINER",400,"Unexpected container fields.");
  }
  return value as Record<string,unknown>;
}
async function actor(pool: DatabasePool, authorization: string | undefined, s: Scope): Promise<Actor> {
  const auth = await authenticateAccessToken(pool,authorization);
  const access = await requireBusinessRole(pool,auth,s.businessId,roles);
  if (!access.staffId) throw new AuthError("An active staff actor is required.",403,"STAFF_ACTOR_REQUIRED");
  return { ...access,staffId:access.staffId };
}
async function verifyScope(client: DatabaseClient, s: Scope, a: Actor, write: boolean) {
  const branch = await client.query("SELECT id FROM branches WHERE business_id=$1 AND id=$2 AND is_active=true " + (write ? "FOR UPDATE" : "FOR SHARE"),[s.businessId,s.branchId]);
  if (!branch.rowCount) throw new ContainerError("BRANCH_NOT_FOUND",404,"Active branch not found.");
  const membership = await client.query(`SELECT m.id FROM business_memberships m JOIN staff st ON st.id=m.staff_id AND st.business_id=m.business_id
    JOIN businesses b ON b.id=m.business_id
    WHERE m.id=$1 AND m.business_id=$2 AND m.staff_id=$3 AND m.status='ACTIVE'
    AND m.role IN ('OWNER','ADMIN','MANAGER') AND st.is_active=true AND b.status='ACTIVE' AND b.business_type='DRINKING_SPOT' FOR SHARE OF m,st,b`,
    [a.membershipId,s.businessId,a.staffId]);
  if (!membership.rowCount) throw new AuthError("Business access is unavailable.",403,"BUSINESS_ACCESS_DENIED");
}
type PoolRow={id:string;business_id:string;branch_id:string;code:string;label:string;initial_usable:number;total_count:string;usable_count:string;outstanding_count:string;damaged_count:string};
type EventRow={id:string;business_id:string;branch_id:string;pool_id:string;customer_id:string|null;actor_staff_id:string;command_id:string;kind:ContainerKind;quantity:number;note:string;occurred_at:Date;operating_day_id:string|null;staff_shift_id:string|null};
const kinds:readonly ContainerKind[]=["ISSUE","RETURN_USABLE","RETURN_DAMAGED","ADD_USABLE","RETIRE_DAMAGED"];
function count(v:unknown){const n=Number(v);if(!Number.isSafeInteger(n)||n<0||n>1000000)throw new ContainerError("COUNT_CONFLICT",409,"Physical container balance invalid.");return n;}
function quantity(v:unknown,allowZero=false){if(typeof v!=="number"||!Number.isSafeInteger(v)||v<(allowZero?0:1)||v>1000000)throw new ContainerError("INVALID_CONTAINER",400,"Enter a whole physical container count.");return v;}
function text(v:unknown,max:number){if(typeof v!=="string"||!v.trim()||v.trim().length>max||/[\u0000-\u001f\u007f]/.test(v))throw new ContainerError("INVALID_CONTAINER",400,"Valid label or note required.");return v.trim();}
function balance(r:PoolRow):ContainerBalance{const b={total:count(r.total_count),usable:count(r.usable_count),outstanding:count(r.outstanding_count),damaged:count(r.damaged_count)};if(b.total!==b.usable+b.outstanding+b.damaged)throw new ContainerError("COUNT_CONFLICT",409,"Container counts do not reconcile.");return b;}
function poolView(r:PoolRow){return {poolId:r.id,businessId:r.business_id,branchId:r.branch_id,code:r.code,label:r.label,initialUsable:r.initial_usable,...balance(r)};}
function eventView(r:EventRow){return {eventId:r.id,businessId:r.business_id,branchId:r.branch_id,poolId:r.pool_id,customerId:r.customer_id,actorStaffId:r.actor_staff_id,commandId:r.command_id,kind:r.kind,quantity:r.quantity,note:r.note,occurredAt:r.occurred_at.toISOString(),operatingDayId:r.operating_day_id,staffShiftId:r.staff_shift_id};}
function fail(e:unknown,reply:FastifyReply){if(e instanceof ContainerError||e instanceof AuthError)return reply.code(e.statusCode).send({error:e.code,message:e.message});const pg=e as {code?:string}|null;if(pg?.code==="23505"||pg?.code==="23514")return reply.code(409).send({error:"COUNT_CONFLICT",message:"Container custody changed; refresh and review."});throw e;}
async function poolById(c:DatabaseClient,s:Scope,id:string){const r=(await c.query<PoolRow>("SELECT * FROM returnable_container_balances WHERE business_id=$1 AND branch_id=$2 AND id=$3",[s.businessId,s.branchId,id])).rows[0];if(!r)throw new ContainerError("POOL_NOT_FOUND",404,"Container pool unavailable.");return r;}
async function audit(c:DatabaseClient,s:Scope,a:Actor,id:string,command:string,event:string,payload:object){await c.query(`INSERT INTO audit_events(business_id,branch_id,actor_staff_id,event_type,entity_type,entity_id,correlation_id,payload) VALUES($1,$2,$3,$4,'RETURNABLE_CONTAINER',$5,$6,$7::jsonb)`,[s.businessId,s.branchId,a.staffId,event,id,command,JSON.stringify(payload)]);}
type HandoverRow={id:string;business_id:string;branch_id:string;pool_id:string;staff_shift_id:string;operating_day_id:string;actor_staff_id:string;command_id:string;expected_usable:number;expected_damaged:number;customer_outstanding:number;counted_usable:number;counted_damaged:number;note:string;occurred_at:Date};
function handoverView(r:HandoverRow){
 const counts={expectedUsable:r.expected_usable,expectedDamaged:r.expected_damaged,customerOutstanding:r.customer_outstanding,countedUsable:r.counted_usable,countedDamaged:r.counted_damaged};
 return {handoverId:r.id,businessId:r.business_id,branchId:r.branch_id,poolId:r.pool_id,staffShiftId:r.staff_shift_id,operatingDayId:r.operating_day_id,actorStaffId:r.actor_staff_id,commandId:r.command_id,...counts,...reviewContainerHandover(counts),note:r.note,occurredAt:r.occurred_at.toISOString()};
}
export function registerReturnableContainerRoutes(app:FastifyInstance,pool:DatabasePool){
 const endpoint="/v1/bar/containers";
 app.get<{Querystring:Query}>(endpoint+"/handovers",async(request,reply)=>{
  try{const s=scope(request.query),a=await actor(pool,request.headers.authorization,s);
   const result=await withTransaction(pool,async c=>{await verifyScope(c,s,a,false);
    const shift=(await c.query<{id:string;operating_day_id:string;opened_at:Date}>("SELECT s.id,s.operating_day_id,s.opened_at FROM staff_shifts s JOIN operating_days d ON d.id=s.operating_day_id AND d.business_id=s.business_id AND d.branch_id=s.branch_id WHERE s.business_id=$1 AND s.branch_id=$2 AND s.staff_id=$3 AND s.status='OPEN' AND d.status='OPEN' AND s.opened_at<=now() AND d.opened_at<=now() ORDER BY s.opened_at DESC LIMIT 1",[s.businessId,s.branchId,a.staffId])).rows[0];
    const rows=await c.query<HandoverRow>("SELECT * FROM returnable_container_handovers WHERE business_id=$1 AND branch_id=$2 ORDER BY (staff_shift_id=$3::uuid) DESC NULLS LAST,occurred_at DESC,id LIMIT 201",[s.businessId,s.branchId,shift?.id??null]);
    return {...s,activeShift:shift?{shiftId:shift.id,operatingDayId:shift.operating_day_id,openedAt:shift.opened_at.toISOString()}:null,handovers:rows.rows.slice(0,200).map(handoverView),hasMore:rows.rows.length>200};
   });return reply.header("Cache-Control","private, no-store").send(result);
  }catch(e){return fail(e,reply);}
 });
 app.post<{Querystring:Query;Body:unknown}>(endpoint+"/handovers",async(request,reply)=>{
  try{const s=scope(request.query),a=await actor(pool,request.headers.authorization,s),b=object(request.body,["poolId","staffShiftId","commandId","expectedUsable","expectedDamaged","customerOutstanding","countedUsable","countedDamaged","note","physicalConfirmed"]),poolId=requiredId(b.poolId),staffShiftId=requiredId(b.staffShiftId),commandId=requiredId(b.commandId),reason=text(b.note,250);
   if(b.physicalConfirmed!==true)throw new ContainerError("INVALID_CONTAINER",400,"Confirm actual physical usable and damaged counts.");
   const counts={expectedUsable:quantity(b.expectedUsable,true),expectedDamaged:quantity(b.expectedDamaged,true),customerOutstanding:quantity(b.customerOutstanding,true),countedUsable:quantity(b.countedUsable,true),countedDamaged:quantity(b.countedDamaged,true)};
   try{reviewContainerHandover(counts);}catch{throw new ContainerError("INVALID_CONTAINER",400,"Invalid physical handover counts.");}
   const result=await withTransaction(pool,async c=>{await verifyScope(c,s,a,true);
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",["container-handover-command:"+s.businessId+":"+commandId]);
    const prior=(await c.query<HandoverRow>("SELECT * FROM returnable_container_handovers WHERE business_id=$1 AND command_id=$2",[s.businessId,commandId])).rows[0];
    if(prior){if(prior.branch_id!==s.branchId||prior.pool_id!==poolId||prior.staff_shift_id!==staffShiftId||prior.actor_staff_id!==a.staffId||prior.expected_usable!==counts.expectedUsable||prior.expected_damaged!==counts.expectedDamaged||prior.customer_outstanding!==counts.customerOutstanding||prior.counted_usable!==counts.countedUsable||prior.counted_damaged!==counts.countedDamaged||prior.note!==reason)throw new ContainerError("COMMAND_CONFLICT",409,"Handover command already used.");return {handover:handoverView(prior),replayed:true};}
    if(!(await c.query("SELECT 1 FROM returnable_container_pools WHERE business_id=$1 AND branch_id=$2 AND id=$3 FOR UPDATE",[s.businessId,s.branchId,poolId])).rowCount)throw new ContainerError("POOL_NOT_FOUND",404,"Container pool unavailable.");
    const p=balance(await poolById(c,s,poolId));
    if(p.usable!==counts.expectedUsable||p.damaged!==counts.expectedDamaged||p.outstanding!==counts.customerOutstanding)throw new ContainerError("COUNT_CONFLICT",409,"Expected custody changed; refresh and recount.");
    const shift=(await c.query<{operating_day_id:string}>("SELECT s.operating_day_id FROM staff_shifts s JOIN operating_days d ON d.id=s.operating_day_id AND d.business_id=s.business_id AND d.branch_id=s.branch_id WHERE s.id=$1 AND s.business_id=$2 AND s.branch_id=$3 AND s.staff_id=$4 AND s.status='OPEN' AND d.status='OPEN' AND s.opened_at<=now() AND d.opened_at<=now() FOR SHARE OF s,d",[staffShiftId,s.businessId,s.branchId,a.staffId])).rows[0];
    if(!shift)throw new ContainerError("SHIFT_UNAVAILABLE",409,"Your open staff shift is required.");
    const id=randomUUID(),at=new Date().toISOString();
    const row=(await c.query<HandoverRow>("INSERT INTO returnable_container_handovers(id,business_id,branch_id,pool_id,staff_shift_id,operating_day_id,actor_staff_id,command_id,expected_usable,expected_damaged,customer_outstanding,counted_usable,counted_damaged,note,occurred_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *",[id,s.businessId,s.branchId,poolId,staffShiftId,shift.operating_day_id,a.staffId,commandId,counts.expectedUsable,counts.expectedDamaged,counts.customerOutstanding,counts.countedUsable,counts.countedDamaged,reason,at])).rows[0]!;
    await audit(c,s,a,id,commandId,"CONTAINER_HANDOVER_COUNTED",{poolId,staffShiftId,...counts,...reviewContainerHandover(counts)});
    return {handover:handoverView(row),replayed:false};
   });return reply.header("Cache-Control","private, no-store").code(result.replayed?200:201).send(result);
  }catch(e){return fail(e,reply);}
 });
 app.get<{Querystring:Query}>(endpoint,async(request,reply)=>{
  try{const s=scope(request.query),a=await actor(pool,request.headers.authorization,s);
   const result=await withTransaction(pool,async c=>{await verifyScope(c,s,a,false);
    const rows=await c.query<PoolRow>("SELECT * FROM returnable_container_balances WHERE business_id=$1 AND branch_id=$2 ORDER BY code,id LIMIT 101",[s.businessId,s.branchId]);
    const held=await c.query<{pool_id:string;customer_id:string;outstanding_count:string}>("SELECT pool_id,customer_id,outstanding_count FROM returnable_container_customer_balances WHERE business_id=$1 AND branch_id=$2 AND outstanding_count<>0 ORDER BY pool_id,customer_id LIMIT 501",[s.businessId,s.branchId]);
    if(rows.rows.length>100||held.rows.length>500)throw new ContainerError("CONTAINER_LIMIT",409,"Container custody report exceeds supported workspace size.");
    const pools=rows.rows.map(poolView),customerBalances=held.rows.map(x=>({poolId:x.pool_id,customerId:x.customer_id,outstanding:count(x.outstanding_count)}));
    for(const p of pools)if(customerBalances.filter(x=>x.poolId===p.poolId).reduce((n,x)=>n+x.outstanding,0)!==p.outstanding)throw new ContainerError("COUNT_CONFLICT",409,"Customer and branch counts do not reconcile.");
    const events=await c.query<EventRow>("SELECT * FROM returnable_container_events WHERE business_id=$1 AND branch_id=$2 ORDER BY occurred_at DESC,id DESC LIMIT 101",[s.businessId,s.branchId]);
    return {...s,pools,customerBalances,events:events.rows.slice(0,100).map(eventView),hasMore:events.rows.length>100};
   });return reply.header("Cache-Control","private, no-store").send(result);
  }catch(e){return fail(e,reply);}
 });
 app.post<{Querystring:Query;Body:unknown}>(endpoint+"/pools",async(request,reply)=>{
  try{const s=scope(request.query),a=await actor(pool,request.headers.authorization,s),b=object(request.body,["poolId","code","label","initialUsable"]),id=requiredId(b.poolId),code=text(b.code,24).toUpperCase(),label=text(b.label,80),initial=quantity(b.initialUsable,true);
   if(!/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(code))throw new ContainerError("INVALID_CONTAINER",400,"Use a short pool code such as BOTTLE-01.");
   if(!["OWNER","ADMIN"].includes(a.role))throw new AuthError("Owner or admin required for pool setup.",403,"CONTAINER_SETUP_DENIED");
   const result=await withTransaction(pool,async c=>{await verifyScope(c,s,a,true);
    const prior=(await c.query<{code:string;label:string;initial_usable:number;created_by_staff_id:string}>("SELECT code,label,initial_usable,created_by_staff_id FROM returnable_container_pools WHERE id=$1 AND business_id=$2 AND branch_id=$3",[id,s.businessId,s.branchId])).rows[0];
    if(prior){if(prior.code!==code||prior.label!==label||prior.initial_usable!==initial||prior.created_by_staff_id!==a.staffId)throw new ContainerError("COMMAND_CONFLICT",409,"Container pool identity already used.");return {pool:poolView(await poolById(c,s,id)),createdBy:a.staffId,replayed:true};}
    if(Number((await c.query("SELECT count(*) FROM returnable_container_pools WHERE business_id=$1 AND branch_id=$2",[s.businessId,s.branchId])).rows[0]?.count)>=100)throw new ContainerError("CONTAINER_LIMIT",409,"Branch pool limit reached.");
    await c.query("INSERT INTO returnable_container_pools(id,business_id,branch_id,code,label,initial_usable,created_by_staff_id,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,now())",[id,s.businessId,s.branchId,code,label,initial,a.staffId]);
    await audit(c,s,a,id,id,"CONTAINER_POOL_CREATED",{code,initialUsable:initial});return {pool:poolView(await poolById(c,s,id)),createdBy:a.staffId,replayed:false};
   });return reply.header("Cache-Control","private, no-store").code(result.replayed?200:201).send(result);
  }catch(e){return fail(e,reply);}
 });
 app.post<{Querystring:Query;Body:unknown}>(endpoint+"/events",async(request,reply)=>{
  try{const s=scope(request.query),a=await actor(pool,request.headers.authorization,s),b=object(request.body,["poolId","customerId","commandId","kind","quantity","note","physicalConfirmed"]),poolId=requiredId(b.poolId),customerId=b.customerId===null?null:requiredId(b.customerId),commandId=requiredId(b.commandId),qty=quantity(b.quantity),reason=text(b.note,250);
   if(typeof b.kind!=="string"||!kinds.includes(b.kind as ContainerKind)||b.physicalConfirmed!==true)throw new ContainerError("INVALID_CONTAINER",400,"Confirm the actual physical movement.");
   const kind=b.kind as ContainerKind,customerMove=["ISSUE","RETURN_USABLE","RETURN_DAMAGED"].includes(kind);
   if(customerMove!==Boolean(customerId))throw new ContainerError("INVALID_CONTAINER",400,"Customer custody movement requires a customer; pool additions and retirement do not.");
   if(!customerMove&&!["OWNER","ADMIN"].includes(a.role))throw new AuthError("Owner/admin approval required for pool changes.",403,"CONTAINER_SETUP_DENIED");
   const result=await withTransaction(pool,async c=>{await verifyScope(c,s,a,true);
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",["container-command:"+s.businessId+":"+commandId]);
    const prior=(await c.query<EventRow>("SELECT * FROM returnable_container_events WHERE business_id=$1 AND command_id=$2",[s.businessId,commandId])).rows[0];
    if(prior){if(prior.branch_id!==s.branchId||prior.pool_id!==poolId||prior.customer_id!==customerId||prior.actor_staff_id!==a.staffId||prior.kind!==kind||prior.quantity!==qty||prior.note!==reason)throw new ContainerError("COMMAND_CONFLICT",409,"Container command already used.");return {event:eventView(prior),pool:poolView(await poolById(c,s,poolId)),replayed:true};}
    if(!(await c.query("SELECT 1 FROM returnable_container_pools WHERE id=$1 AND business_id=$2 AND branch_id=$3 FOR UPDATE",[poolId,s.businessId,s.branchId])).rowCount)throw new ContainerError("POOL_NOT_FOUND",404,"Container pool unavailable.");
    if(customerId&&!(await c.query("SELECT 1 FROM customers WHERE id=$1 AND business_id=$2 AND ($3<>'ISSUE' OR is_active) FOR SHARE",[customerId,s.businessId,kind])).rowCount)throw new ContainerError("CUSTOMER_UNAVAILABLE",404,"Customer unavailable.");
    const held=customerId?Number((await c.query("SELECT COALESCE(SUM(outstanding_count),0) AS held FROM returnable_container_customer_balances WHERE pool_id=$1 AND customer_id=$2",[poolId,customerId])).rows[0]?.held):0;
    const p=await poolById(c,s,poolId);
    try{applyContainerCount(balance(p),kind,qty,held);}catch{throw new ContainerError("COUNT_CONFLICT",409,"Movement exceeds available containers or customer custody.");}
    const id=randomUUID(),at=new Date().toISOString();
    const day=(await c.query<{id:string}>("SELECT id FROM operating_days WHERE business_id=$1 AND branch_id=$2 AND opened_at<=$3 AND (closed_at IS NULL OR $3<=closed_at) ORDER BY opened_at DESC,id DESC LIMIT 1 FOR SHARE",[s.businessId,s.branchId,at])).rows[0]?.id??null;
    const shift=day?(await c.query<{id:string}>("SELECT id FROM staff_shifts WHERE business_id=$1 AND branch_id=$2 AND operating_day_id=$3 AND staff_id=$4 AND opened_at<=$5 AND (closed_at IS NULL OR $5<=closed_at) ORDER BY opened_at DESC,id DESC LIMIT 1 FOR SHARE",[s.businessId,s.branchId,day,a.staffId,at])).rows[0]?.id??null:null;
    const row=(await c.query<EventRow>(`INSERT INTO returnable_container_events(id,business_id,branch_id,pool_id,customer_id,actor_staff_id,command_id,kind,quantity,note,occurred_at,operating_day_id,staff_shift_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,[id,s.businessId,s.branchId,poolId,customerId,a.staffId,commandId,kind,qty,reason,at,day,shift])).rows[0]!;
    await audit(c,s,a,id,commandId,"CONTAINER_"+kind,{poolId,customerId,quantity:qty,operatingDayId:day,staffShiftId:shift});
    return {event:eventView(row),pool:poolView(await poolById(c,s,poolId)),replayed:false};
   });return reply.header("Cache-Control","private, no-store").code(result.replayed?200:201).send(result);
  }catch(e){return fail(e,reply);}
 });
}
