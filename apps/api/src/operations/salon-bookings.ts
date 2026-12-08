import type { FastifyInstance, FastifyReply } from "fastify";
import { createSalonBooking, applySalonBookingCommand, sameSalonDraft, SalonBookingError } from "@tradeos/domain";
import type {SalonBooking,SalonBookingDraft,SalonBookingCommand} from "@tradeos/contracts";
import { requireBusinessRole, type BusinessAccess, type BusinessRole } from "../auth/authorization.js";
import { authenticateAccessToken, AuthError } from "../auth/security.js";
import { withTransaction, type DatabaseClient, type DatabasePool } from "../db.js";

const roles: readonly BusinessRole[] = ["OWNER", "ADMIN", "MANAGER"];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Scope = { businessId: string; branchId: string };
type Query = { businessId?: string; branchId?: string; from?: string; to?: string };
type Actor = BusinessAccess & { staffId: string };
class SalonRequestError extends Error {
  readonly code: string; readonly statusCode: number;
  constructor(code: string, statusCode: number, message: string) { super(message); this.code=code; this.statusCode=statusCode; }
}
function requiredId(value: unknown): string {
  if (typeof value !== "string" || !uuid.test(value)) throw new SalonRequestError("INVALID_SCOPE",400,"Valid identifiers are required.");
  return value.toLowerCase();
}
function scope(query: Query): Scope {
  return { businessId: requiredId(query.businessId), branchId: requiredId(query.branchId) };
}
function object(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) {
    throw new SalonRequestError("INVALID_BOOKING",400,"Unexpected or invalid appointment fields.");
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
  if (!branch.rowCount) throw new SalonRequestError("BRANCH_NOT_FOUND",404,"Active branch not found.");
  const membership = await client.query(`SELECT m.id FROM business_memberships m JOIN staff st ON st.id=m.staff_id AND st.business_id=m.business_id
    JOIN businesses b ON b.id=m.business_id
    WHERE m.id=$1 AND m.business_id=$2 AND m.staff_id=$3 AND m.status='ACTIVE'
    AND m.role IN ('OWNER','ADMIN','MANAGER') AND st.is_active=true AND b.status='ACTIVE' AND b.business_type='SALON_BARBER' FOR SHARE OF m,st,b`,
    [a.membershipId,s.businessId,a.staffId]);
  if (!membership.rowCount) throw new AuthError("Business access is unavailable.",403,"BUSINESS_ACCESS_DENIED");
}
async function audit(client:DatabaseClient,s:Scope,a:Actor,b:SalonBooking,event:string,correlation:string){
  await client.query(`INSERT INTO audit_events(business_id,branch_id,actor_staff_id,event_type,entity_type,entity_id,correlation_id,payload)
    VALUES($1,$2,$3,$4,'SALON_BOOKING',$5,$6,$7::jsonb)`,
    [s.businessId,s.branchId,a.staffId,event,b.bookingId,correlation,JSON.stringify({revision:b.revision,state:b.state})]);
}
function fail(error:unknown,reply:FastifyReply){
  if(error instanceof SalonRequestError||error instanceof AuthError)return reply.code(error.statusCode).send({error:error.code,message:error.message});
  if(error instanceof SalonBookingError)return reply.code(error.code==="INVALID_BOOKING"?400:409).send({error:error.code,message:error.message});
  const pg=error as {code?:string;constraint?:string}|null;
  if(pg?.code==="23P01"&&["salon_staff_no_overlap","salon_chair_no_overlap"].includes(pg.constraint??""))
    return reply.code(409).send({error:"APPOINTMENT_OVERLAP",message:"The staff member or chair is already booked during this time."});
  if(pg?.code==="23505"&&pg.constraint==="salon_bookings_pkey")return reply.code(409).send({error:"BOOKING_ID_CONFLICT",message:"Appointment reference already used."});
  throw error;
}
function calendarInstant(v:unknown):string{
  if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(Date.parse(v)).toISOString()!==v)
    throw new SalonRequestError("INVALID_RANGE",400,"Use a valid UTC calendar interval.");
  return v;
}
export function registerSalonBookingRoutes(app:FastifyInstance,pool:DatabasePool){
  const endpoint="/v1/salon/bookings";
  app.get<{Querystring:Query}>(endpoint,async(request,reply)=>{
    try{
      const s=scope(request.query),a=await actor(pool,request.headers.authorization,s);
      const from=calendarInstant(request.query.from),to=calendarInstant(request.query.to);
      if(Date.parse(to)<=Date.parse(from)||Date.parse(to)-Date.parse(from)>31*86400000)throw new SalonRequestError("INVALID_RANGE",400,"Choose a calendar interval of up to 31 days.");
      const result=await withTransaction(pool,async client=>{
        await verifyScope(client,s,a,false);
        const rows=await client.query<{snapshot:SalonBooking}>(`SELECT snapshot FROM salon_bookings WHERE business_id=$1 AND branch_id=$2
          AND starts_at<$4::timestamptz AND ends_at>$3::timestamptz ORDER BY starts_at,id LIMIT 501`,[s.businessId,s.branchId,from,to]);
        return {bookings:rows.rows.slice(0,500).map(r=>r.snapshot),hasMore:rows.rows.length>500};
      });
      return reply.header("Cache-Control","private, no-store").send(result);
    }catch(e){return fail(e,reply);}
  });
  app.post<{Querystring:Query;Body:unknown}>(endpoint,async(request,reply)=>{
    try{
      const s=scope(request.query),a=await actor(pool,request.headers.authorization,s);
      const body=object(request.body,["bookingId","staffId","chairCode","serviceLabel","startsAt","endsAt"]);
      const draft=createSalonBooking(body as unknown as SalonBookingDraft,s,a.staffId);
      const result=await withTransaction(pool,async client=>{
        await verifyScope(client,s,a,true);
        const row=(await client.query<{snapshot:SalonBooking}>("SELECT snapshot FROM salon_bookings WHERE business_id=$1 AND branch_id=$2 AND id=$3",[s.businessId,s.branchId,draft.bookingId])).rows[0];
        if(row){
          if(!sameSalonDraft(row.snapshot,draft))throw new SalonRequestError("BOOKING_ID_CONFLICT",409,"Appointment reference already used.");
          return {booking:row.snapshot,replayed:true};
        }
        if(!(await client.query("SELECT id FROM staff WHERE business_id=$1 AND id=$2 AND is_active=true FOR SHARE",[s.businessId,draft.staffId])).rowCount)
          throw new SalonRequestError("STAFF_UNAVAILABLE",400,"Select an active staff member in this business.");
        await client.query(`INSERT INTO salon_bookings(id,business_id,branch_id,staff_id,created_by_staff_id,chair_code,starts_at,ends_at,state,revision,snapshot)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,'BOOKED',0,$9::jsonb)`,[draft.bookingId,s.businessId,s.branchId,draft.staffId,a.staffId,draft.chairCode,draft.startsAt,draft.endsAt,JSON.stringify(draft)]);
        await audit(client,s,a,draft,"SALON_BOOKING_CREATED",draft.bookingId);
        return {booking:draft,replayed:false};
      });
      return reply.header("Cache-Control","private, no-store").code(result.replayed?200:201).send(result);
    }catch(e){return fail(e,reply);}
  });
  app.patch<{Querystring:Query;Params:{bookingId:string};Body:unknown}>(endpoint+"/:bookingId",async(request,reply)=>{
    try{
      const s=scope(request.query),a=await actor(pool,request.headers.authorization,s),bookingId=requiredId(request.params.bookingId);
      const body=object(request.body,["commandId","expectedRevision","action","reason"]);
      const command:SalonBookingCommand={...s,actorStaffId:a.staffId,commandId:requiredId(body.commandId),
        expectedRevision:body.expectedRevision as number,action:body.action as SalonBookingCommand["action"],
        ...(body.reason!==undefined?{reason:body.reason as string}:{})};
      const result=await withTransaction(pool,async client=>{
        await verifyScope(client,s,a,true);
        const row=(await client.query<{snapshot:SalonBooking}>("SELECT snapshot FROM salon_bookings WHERE business_id=$1 AND branch_id=$2 AND id=$3 FOR UPDATE",[s.businessId,s.branchId,bookingId])).rows[0];
        if(!row)throw new SalonRequestError("BOOKING_NOT_FOUND",404,"Appointment not found.");
        const next=applySalonBookingCommand(row.snapshot,command);
        if(!next.replayed){
          await client.query("UPDATE salon_bookings SET state=$4,revision=$5,snapshot=$6::jsonb,updated_at=now() WHERE business_id=$1 AND branch_id=$2 AND id=$3",
            [s.businessId,s.branchId,bookingId,next.booking.state,next.booking.revision,JSON.stringify(next.booking)]);
          await audit(client,s,a,next.booking,"SALON_BOOKING_TRANSITION",command.commandId);
        }
        return next;
      });
      return reply.header("Cache-Control","private, no-store").send(result);
    }catch(e){return fail(e,reply);}
  });
}
