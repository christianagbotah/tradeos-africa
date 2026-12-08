import type { FastifyInstance, FastifyReply } from "fastify";
import { enterParking, exitParking, parkingBayCode, parkingTicket, type ParkingSession } from "@tradeos/domain";
import { requireBusinessRole, type BusinessAccess, type BusinessRole } from "../auth/authorization.js";
import { authenticateAccessToken, AuthError } from "../auth/security.js";
import { withTransaction, type DatabaseClient, type DatabasePool } from "../db.js";

const roles: readonly BusinessRole[] = ["OWNER", "ADMIN", "MANAGER"];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Scope = { businessId: string; branchId: string };
type Query = { businessId?: string; branchId?: string; from?: string; to?: string };
type Actor = BusinessAccess & { staffId: string };
class ParkingRequestError extends Error {
  readonly code: string; readonly statusCode: number;
  constructor(code: string, statusCode: number, message: string) { super(message); this.code=code; this.statusCode=statusCode; }
}
function requiredId(value: unknown): string {
  if (typeof value !== "string" || !uuid.test(value)) throw new ParkingRequestError("INVALID_SCOPE",400,"Valid identifiers are required.");
  return value.toLowerCase();
}
function scope(query: Query): Scope {
  return { businessId: requiredId(query.businessId), branchId: requiredId(query.branchId) };
}
function object(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) {
    throw new ParkingRequestError("INVALID_PARKING",400,"Unexpected or invalid parking fields.");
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
  if (!branch.rowCount) throw new ParkingRequestError("BRANCH_NOT_FOUND",404,"Active branch not found.");
  const membership = await client.query(`SELECT m.id FROM business_memberships m JOIN staff st ON st.id=m.staff_id AND st.business_id=m.business_id
    JOIN businesses b ON b.id=m.business_id
    WHERE m.id=$1 AND m.business_id=$2 AND m.staff_id=$3 AND m.status='ACTIVE'
    AND m.role IN ('OWNER','ADMIN','MANAGER') AND st.is_active=true AND b.status='ACTIVE' AND b.business_type='CAR_PARK' FOR SHARE OF m,st,b`,
    [a.membershipId,s.businessId,a.staffId]);
  if (!membership.rowCount) throw new AuthError("Business access is unavailable.",403,"BUSINESS_ACCESS_DENIED");
}
type Bay={id:string;bay_code:string;created_by_staff_id:string};
type Row={id:string;business_id:string;branch_id:string;bay_id:string;bay_code:string;entry_command_id:string;entered_by_staff_id:string;entered_at:Date;exit_command_id:string|null;exited_by_staff_id:string|null;exited_at:Date|null;exit_reason:string|null};
function view(r:Row):ParkingSession{
 return {businessId:r.business_id,branchId:r.branch_id,sessionId:r.id,bayCode:r.bay_code,entryCommandId:r.entry_command_id,enteredBy:r.entered_by_staff_id,enteredAt:r.entered_at.toISOString(),
 state:r.exited_at?"EXITED":"OCCUPIED",revision:r.exited_at?1:0,exitCommandId:r.exit_command_id,exitedBy:r.exited_by_staff_id,exitedAt:r.exited_at?.toISOString()??null,exitReason:r.exit_reason};
}
function ticket(r:Row){return {...view(r),bayId:r.bay_id,ticket:parkingTicket(r.id)};}
function fail(e:unknown,reply:FastifyReply){
 if(e instanceof ParkingRequestError||e instanceof AuthError)return reply.code(e.statusCode).send({error:e.code,message:e.message});
 const pg=e as {code?:string}|null;
 if(pg?.code==="23505"||pg?.code==="23514")return reply.code(409).send({error:"PARKING_CONFLICT",message:"Parking bay or ticket changed. Refresh and review."});
 throw e;
}
function code(v:unknown){try{return parkingBayCode(v);}catch{throw new ParkingRequestError("INVALID_PARKING",400,"Use a short bay code such as A-01.");}}
async function audit(c:DatabaseClient,s:Scope,a:Actor,entityId:string,correlation:string,eventType:string,payload:object){
 await c.query(`INSERT INTO audit_events(business_id,branch_id,actor_staff_id,event_type,entity_type,entity_id,correlation_id,payload)
 VALUES($1,$2,$3,$4,'PARKING',$5,$6,$7::jsonb)`,[s.businessId,s.branchId,a.staffId,eventType,entityId,correlation,JSON.stringify(payload)]);
}
const joined="SELECT p.*,b.bay_code FROM parking_sessions p JOIN parking_bays b ON b.id=p.bay_id AND b.business_id=p.business_id AND b.branch_id=p.branch_id";
export function registerParkingRoutes(app:FastifyInstance,pool:DatabasePool){
 const endpoint="/v1/parking";
 app.get<{Querystring:Query}>(endpoint,async(request,reply)=>{
  try{
   const s=scope(request.query),a=await actor(pool,request.headers.authorization,s);
   const result=await withTransaction(pool,async c=>{
    await verifyScope(c,s,a,false);
    const bays=await c.query<Bay>("SELECT id,bay_code,created_by_staff_id FROM parking_bays WHERE business_id=$1 AND branch_id=$2 ORDER BY bay_code,id",[s.businessId,s.branchId]);
    if(bays.rows.length>500)throw new ParkingRequestError("PARKING_LIMIT",409,"Capacity exceeds this workspace limit.");
    const active=await c.query<Row>(joined+" WHERE p.business_id=$1 AND p.branch_id=$2 AND p.exited_at IS NULL ORDER BY b.bay_code,p.id",[s.businessId,s.branchId]);
    const exited=await c.query<Row>(joined+" WHERE p.business_id=$1 AND p.branch_id=$2 AND p.exited_at IS NOT NULL ORDER BY p.exited_at DESC,p.id LIMIT 51",[s.businessId,s.branchId]);
    const byBay=new Map(active.rows.map(r=>[r.bay_id,ticket(r)]));
    return {...s,capacity:bays.rows.length,occupied:active.rows.length,available:bays.rows.length-active.rows.length,bays:bays.rows.map(b=>({bayId:b.id,bayCode:b.bay_code,session:byBay.get(b.id)??null})),recentExited:exited.rows.slice(0,50).map(ticket),hasOlderExited:exited.rows.length>50};
   });
   return reply.header("Cache-Control","private, no-store").send(result);
  }catch(e){return fail(e,reply);}
 });
 app.post<{Querystring:Query;Body:unknown}>(endpoint+"/bays",async(request,reply)=>{
  try{
   const s=scope(request.query),a=await actor(pool,request.headers.authorization,s),b=object(request.body,["bayId","bayCode"]),bayId=requiredId(b.bayId),bayCode=code(b.bayCode);
   if(!["OWNER","ADMIN"].includes(a.role))throw new AuthError("Only owners and administrators can configure bays.",403,"PARKING_CAPACITY_DENIED");
   const result=await withTransaction(pool,async c=>{
    await verifyScope(c,s,a,true);
    const prior=(await c.query<Bay>("SELECT id,bay_code,created_by_staff_id FROM parking_bays WHERE id=$1 AND business_id=$2 AND branch_id=$3",[bayId,s.businessId,s.branchId])).rows[0];
    if(prior){if(prior.bay_code!==bayCode||prior.created_by_staff_id!==a.staffId)throw new ParkingRequestError("COMMAND_CONFLICT",409,"Bay identity already used.");return {bay:{...s,bayId,bayCode,createdByStaffId:a.staffId},replayed:true};}
    const count=Number((await c.query("SELECT count(*) FROM parking_bays WHERE business_id=$1 AND branch_id=$2",[s.businessId,s.branchId])).rows[0]?.count);
    if(!Number.isSafeInteger(count)||count>=500)throw new ParkingRequestError("PARKING_LIMIT",409,"A branch can configure up to 500 numbered bays.");
    await c.query("INSERT INTO parking_bays(id,business_id,branch_id,bay_code,created_by_staff_id,created_at) VALUES($1,$2,$3,$4,$5,now())",[bayId,s.businessId,s.branchId,bayCode,a.staffId]);
    await audit(c,s,a,bayId,bayId,"PARKING_BAY_CREATED",{bayCode});
    return {bay:{...s,bayId,bayCode,createdByStaffId:a.staffId},replayed:false};
   });
   return reply.header("Cache-Control","private, no-store").code(result.replayed?200:201).send(result);
  }catch(e){return fail(e,reply);}
 });
 app.post<{Querystring:Query;Body:unknown}>(endpoint+"/sessions",async(request,reply)=>{
  try{
   const s=scope(request.query),a=await actor(pool,request.headers.authorization,s),b=object(request.body,["sessionId","commandId","bayId"]),sessionId=requiredId(b.sessionId),commandId=requiredId(b.commandId),bayId=requiredId(b.bayId);
   const result=await withTransaction(pool,async c=>{
    await verifyScope(c,s,a,true);
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",["parking-command:"+s.businessId+":"+commandId]);
    const prior=(await c.query<Row>(joined+" WHERE p.business_id=$1 AND (p.entry_command_id=$2 OR p.exit_command_id=$2)",[s.businessId,commandId])).rows[0];
    if(prior){
     if(prior.branch_id!==s.branchId||prior.id!==sessionId||prior.bay_id!==bayId||prior.entry_command_id!==commandId||prior.entered_by_staff_id!==a.staffId)throw new ParkingRequestError("COMMAND_CONFLICT",409,"Parking command already used.");
     return {session:ticket(prior),replayed:true};
    }
    const bay=(await c.query<Bay>("SELECT id,bay_code,created_by_staff_id FROM parking_bays WHERE id=$1 AND business_id=$2 AND branch_id=$3 FOR SHARE",[bayId,s.businessId,s.branchId])).rows[0];
    if(!bay)throw new ParkingRequestError("BAY_NOT_FOUND",404,"Configured bay not found.");
    if((await c.query("SELECT 1 FROM parking_sessions WHERE bay_id=$1 AND exited_at IS NULL",[bayId])).rowCount)throw new ParkingRequestError("BAY_OCCUPIED",409,"This bay is already occupied.");
    const session=enterParking(s,{sessionId,bayCode:bay.bay_code,commandId,actorStaffId:a.staffId,occurredAt:new Date().toISOString()});
    await c.query("INSERT INTO parking_sessions(id,business_id,branch_id,bay_id,entry_command_id,entered_by_staff_id,entered_at) VALUES($1,$2,$3,$4,$5,$6,$7)",[sessionId,s.businessId,s.branchId,bayId,commandId,a.staffId,session.enteredAt]);
    await audit(c,s,a,sessionId,commandId,"PARKING_ENTRY",{bayId,bayCode:bay.bay_code});
    return {session:{...session,bayId,ticket:parkingTicket(sessionId)},replayed:false};
   });
   return reply.header("Cache-Control","private, no-store").code(result.replayed?200:201).send(result);
  }catch(e){return fail(e,reply);}
 });
 app.patch<{Querystring:Query;Params:{sessionId:string};Body:unknown}>(endpoint+"/sessions/:sessionId",async(request,reply)=>{
  try{
   const s=scope(request.query),a=await actor(pool,request.headers.authorization,s),sessionId=requiredId(request.params.sessionId),b=object(request.body,["commandId","expectedRevision","reason"]),commandId=requiredId(b.commandId);
   if(b.expectedRevision!==0||typeof b.reason!=="string"||!b.reason.trim()||b.reason.trim().length>250||/[\u0000-\u001f\u007f]/.test(b.reason))throw new ParkingRequestError("INVALID_PARKING",400,"Exit reason and original revision required.");
   const reason=b.reason.trim();
   const result=await withTransaction(pool,async c=>{
    await verifyScope(c,s,a,true);
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",["parking-command:"+s.businessId+":"+commandId]);
    const prior=(await c.query<Row>(joined+" WHERE p.business_id=$1 AND (p.entry_command_id=$2 OR p.exit_command_id=$2)",[s.businessId,commandId])).rows[0];
    if(prior&&(prior.id!==sessionId||prior.branch_id!==s.branchId||prior.exit_command_id!==commandId||prior.exited_by_staff_id!==a.staffId||prior.exit_reason!==reason))throw new ParkingRequestError("COMMAND_CONFLICT",409,"Parking command already used.");
    const r=(await c.query<Row>(joined+" WHERE p.business_id=$1 AND p.branch_id=$2 AND p.id=$3 FOR UPDATE OF p",[s.businessId,s.branchId,sessionId])).rows[0];
    if(!r)throw new ParkingRequestError("SESSION_NOT_FOUND",404,"Parking ticket not found in this branch.");
    if(r.exited_at&&r.exit_command_id!==commandId)throw new ParkingRequestError("REVISION_CONFLICT",409,"Parking ticket already exited.");
    const next=exitParking(view(r),{...s,commandId,actorStaffId:a.staffId,expectedRevision:0,occurredAt:new Date().toISOString(),reason});
    if(!next.replayed){
     await c.query("UPDATE parking_sessions SET exit_command_id=$2,exited_by_staff_id=$3,exited_at=$4,exit_reason=$5 WHERE id=$1",[sessionId,commandId,a.staffId,next.session.exitedAt,reason]);
     await audit(c,s,a,sessionId,commandId,"PARKING_EXIT",{bayId:r.bay_id,bayCode:r.bay_code});
    }
    return {session:{...next.session,bayId:r.bay_id,ticket:parkingTicket(sessionId)},replayed:next.replayed};
   });
   return reply.header("Cache-Control","private, no-store").send(result);
  }catch(e){return fail(e,reply);}
 });
}
