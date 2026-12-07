import type { FastifyInstance, FastifyReply } from "fastify";
import { reviewSalonCommissions, type SalonCommissionLine } from "@tradeos/domain";
import { requireBusinessRole, type BusinessAccess, type BusinessRole } from "../auth/authorization.js";
import { authenticateAccessToken, AuthError } from "../auth/security.js";
import { withTransaction, type DatabaseClient, type DatabasePool } from "../db.js";

const roles: readonly BusinessRole[] = ["OWNER", "ADMIN"];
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
    throw new SalonRequestError("INVALID_BOOKING",400,"Unexpected or invalid attribution fields.");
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
    AND m.role IN ('OWNER','ADMIN') AND st.is_active=true AND b.status='ACTIVE' AND b.business_type='SALON_BARBER' FOR SHARE OF m,st,b`,
    [a.membershipId,s.businessId,a.staffId]);
  if (!membership.rowCount) throw new AuthError("Business access is unavailable.",403,"BUSINESS_ACCESS_DENIED");
}
type Row={business_id:string;branch_id:string;sale_line_id:string;sale_id:string;booking_id:string;staff_id:string;actor_staff_id:string;command_id:string;revision:number;rate_bps:number;reason:string};
function view(r:Row){return {businessId:r.business_id,branchId:r.branch_id,saleLineId:r.sale_line_id,saleId:r.sale_id,bookingId:r.booking_id,staffId:r.staff_id,actorStaffId:r.actor_staff_id,commandId:r.command_id,revision:r.revision,rateBps:r.rate_bps,reason:r.reason};}
function fail(e:unknown,reply:FastifyReply){
 if(e instanceof SalonRequestError||e instanceof AuthError)return reply.code(e.statusCode).send({error:e.code,message:e.message});
 const pg=e as {code?:string}|null;
 if(pg?.code==="23505"||pg?.code==="23514")return reply.code(409).send({error:"ATTRIBUTION_CONFLICT",message:"Attribution evidence changed. Refresh and review."});
 throw e;
}
function utc(v:unknown):string{
 if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(Date.parse(v)).toISOString()!==v)throw new SalonRequestError("INVALID_RANGE",400,"Use an explicit UTC calendar interval.");
 return v;
}
export function registerSalonCommissionRoutes(app:FastifyInstance,pool:DatabasePool){
 const endpoint="/v1/salon/service-attributions";
 app.post<{Querystring:Query;Body:unknown}>(endpoint,async(request,reply)=>{
  try{
   const s=scope(request.query),a=await actor(pool,request.headers.authorization,s),b=object(request.body,["saleLineId","bookingId","commandId","expectedRevision","rateBps","reason"]);
   const lineId=requiredId(b.saleLineId),bookingId=requiredId(b.bookingId),commandId=requiredId(b.commandId);
   if(typeof b.expectedRevision!=="number"||!Number.isInteger(b.expectedRevision)||b.expectedRevision<0||b.expectedRevision>=1000||
      typeof b.rateBps!=="number"||!Number.isInteger(b.rateBps)||b.rateBps<0||b.rateBps>10000||
      typeof b.reason!=="string"||!b.reason.trim()||b.reason.trim().length>500||/[\u0000-\u001f\u007f]/.test(b.reason))
      throw new SalonRequestError("INVALID_ATTRIBUTION",400,"Choose a valid revision, rate and reason.");
   const revision=b.expectedRevision+1,rate=b.rateBps,reason=b.reason.trim();
   const result=await withTransaction(pool,async client=>{
    await verifyScope(client,s,a,true);
    const existing=(await client.query<Row>("SELECT * FROM salon_service_attribution_events WHERE business_id=$1 AND command_id=$2",[s.businessId,commandId])).rows[0];
    if(existing){
     if(existing.branch_id!==s.branchId||existing.actor_staff_id!==a.staffId||existing.sale_line_id!==lineId||existing.booking_id!==bookingId||existing.revision!==revision||existing.rate_bps!==rate||existing.reason!==reason)throw new SalonRequestError("COMMAND_CONFLICT",409,"Command identity already used.");
     return {attribution:view(existing),replayed:true};
    }
    const line=(await client.query<{sale_id:string}>(`SELECT l.sale_id FROM sale_lines l JOIN sales s ON s.id=l.sale_id AND s.business_id=l.business_id
      WHERE l.business_id=$1 AND s.branch_id=$2 AND l.id=$3 AND l.item_kind='SERVICE'
      AND s.status IN ('COMPLETED','PARTIALLY_REFUNDED','REFUNDED') AND s.completed_at IS NOT NULL FOR UPDATE OF l`,[s.businessId,s.branchId,lineId])).rows[0];
    const booking=(await client.query<{staff_id:string}>(`SELECT staff_id FROM salon_bookings WHERE business_id=$1 AND branch_id=$2 AND id=$3 AND state='COMPLETED' FOR SHARE`,[s.businessId,s.branchId,bookingId])).rows[0];
    if(!line||!booking)throw new SalonRequestError("SOURCE_UNAVAILABLE",404,"A completed appointment and posted service line in this branch are required.");
    const prior=(await client.query<{revision:number}>("SELECT revision FROM salon_service_attribution_events WHERE sale_line_id=$1 ORDER BY revision DESC LIMIT 1",[lineId])).rows[0]?.revision??0;
    if(prior!==revision-1)throw new SalonRequestError("REVISION_CONFLICT",409,"Refresh the service attribution before correcting it.");
    const inserted=(await client.query<Row>(`INSERT INTO salon_service_attribution_events(business_id,branch_id,sale_line_id,sale_id,booking_id,staff_id,actor_staff_id,command_id,revision,rate_bps,reason)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,[s.businessId,s.branchId,lineId,line.sale_id,bookingId,booking.staff_id,a.staffId,commandId,revision,rate,reason])).rows[0]!;
    await client.query(`INSERT INTO audit_events(business_id,branch_id,actor_staff_id,event_type,entity_type,entity_id,correlation_id,payload)
      VALUES($1,$2,$3,'SALON_SERVICE_ATTRIBUTED','SALON_SERVICE_LINE',$4,$5,$6::jsonb)`,[s.businessId,s.branchId,a.staffId,lineId,commandId,JSON.stringify({bookingId,staffId:booking.staff_id,revision,rateBps:rate})]);
    return {attribution:view(inserted),replayed:false};
   });
   return reply.header("Cache-Control","private, no-store").code(result.replayed?200:201).send(result);
  }catch(e){return fail(e,reply);}
 });
 // Only canonical posted service lines in the selected sale-date interval.
 app.get<{Querystring:Query}>(endpoint+"/candidates",async(request,reply)=>{
  try{
   const s=scope(request.query),a=await actor(pool,request.headers.authorization,s),from=utc(request.query.from),to=utc(request.query.to);
   if(Date.parse(to)<=Date.parse(from)||Date.parse(to)-Date.parse(from)>31*86400000)throw new SalonRequestError("INVALID_RANGE",400,"Choose a calendar interval of up to 31 days.");
   const result=await withTransaction(pool,async client=>{
    await verifyScope(client,s,a,false);
    const rows=await client.query<{sale_line_id:string;sale_id:string;service_label:string;completed_at:Date;currency_code:string;net_minor:string;revision:number|null;booking_id:string|null;staff_id:string|null;rate_bps:number|null}>(`SELECT l.id AS sale_line_id,s.id AS sale_id,l.item_name_snapshot AS service_label,s.completed_at,s.currency_code,l.line_net_minor AS net_minor,
      a.revision,a.booking_id,a.staff_id,a.rate_bps
      FROM sale_lines l JOIN sales s ON s.id=l.sale_id AND s.business_id=l.business_id
      LEFT JOIN LATERAL (SELECT revision,booking_id,staff_id,rate_bps FROM salon_service_attribution_events
        WHERE sale_line_id=l.id AND business_id=s.business_id AND branch_id=s.branch_id ORDER BY revision DESC LIMIT 1) a ON true
      WHERE s.business_id=$1 AND s.branch_id=$2 AND l.item_kind='SERVICE'
      AND s.status IN ('COMPLETED','PARTIALLY_REFUNDED','REFUNDED') AND s.completed_at>=$3::timestamptz AND s.completed_at<$4::timestamptz
      ORDER BY s.completed_at,l.id LIMIT 501`,[s.businessId,s.branchId,from,to]);
    if(rows.rows.length>500)throw new SalonRequestError("REPORT_TOO_LARGE",400,"Choose a shorter interval; service list would be incomplete.");
    return {...s,from,to,items:rows.rows.map(r=>{
     const netMinor=Number(r.net_minor);
     if(!Number.isSafeInteger(netMinor)||netMinor<0)throw new SalonRequestError("INVALID_SERVICE_EVIDENCE",409,"A service amount could not be verified.");
     return {saleLineId:r.sale_line_id,saleId:r.sale_id,serviceLabel:r.service_label,saleCompletedAt:r.completed_at.toISOString(),currencyCode:r.currency_code,netMinor,
       revision:r.revision??0,bookingId:r.booking_id,staffId:r.staff_id,rateBps:r.rate_bps};
    })};
   });
   return reply.header("Cache-Control","private, no-store").send(result);
  }catch(e){return fail(e,reply);}
 });
 app.get<{Querystring:Query}>(endpoint,async(request,reply)=>{
  try{
   const s=scope(request.query),a=await actor(pool,request.headers.authorization,s),from=utc(request.query.from),to=utc(request.query.to);
   if(Date.parse(to)<=Date.parse(from)||Date.parse(to)-Date.parse(from)>31*86400000)throw new SalonRequestError("INVALID_RANGE",400,"Choose a calendar interval of up to 31 days.");
   const result=await withTransaction(pool,async client=>{
    await verifyScope(client,s,a,false);
    const rows=await client.query<Row&{currency_code:string;gross:string;returned:string;completed_at:Date;sale_state:SalonCommissionLine["saleState"]}>(`WITH latest AS (
      SELECT DISTINCT ON(sale_line_id) * FROM salon_service_attribution_events WHERE business_id=$1 AND branch_id=$2 ORDER BY sale_line_id,revision DESC
     ) SELECT a.*,s.currency_code,l.line_net_minor AS gross,s.completed_at,s.status AS sale_state,
      COALESCE((SELECT SUM(rl.net_revenue_reversal_minor) FROM return_lines rl JOIN return_cases rc ON rc.id=rl.return_case_id
        WHERE rl.original_sale_line_id=l.id AND rc.original_sale_id=s.id AND rc.business_id=a.business_id AND rc.branch_id=a.branch_id
        AND rc.status IN ('APPROVED','PROCESSING','COMPLETED')),0) AS returned
      FROM latest a JOIN sale_lines l ON l.id=a.sale_line_id AND l.business_id=a.business_id AND l.sale_id=a.sale_id AND l.item_kind='SERVICE'
      JOIN sales s ON s.id=a.sale_id AND s.business_id=a.business_id AND s.branch_id=a.branch_id
      JOIN salon_bookings b ON b.id=a.booking_id AND b.business_id=a.business_id AND b.branch_id=a.branch_id AND b.staff_id=a.staff_id AND b.state='COMPLETED'
      WHERE s.completed_at>=$3::timestamptz AND s.completed_at<$4::timestamptz AND s.status IN ('COMPLETED','PARTIALLY_REFUNDED','REFUNDED')
      ORDER BY s.completed_at,a.sale_line_id LIMIT 501`,[s.businessId,s.branchId,from,to]);
    if(rows.rows.length>500)throw new SalonRequestError("REPORT_TOO_LARGE",400,"Choose a shorter interval; totals would be incomplete.");
    const review=reviewSalonCommissions(s,rows.rows.map(r=>({businessId:r.business_id,branchId:r.branch_id,bookingId:r.booking_id,staffId:r.staff_id,saleLineId:r.sale_line_id,currencyCode:r.currency_code,grossServiceNetMinor:Number(r.gross),acceptedReturnNetMinor:Number(r.returned),rateBps:r.rate_bps,bookingState:"COMPLETED",itemKind:"SERVICE",saleState:r.sale_state})));
    return {businessId:s.businessId,branchId:s.branchId,from,to,scope:"ATTRIBUTED_SERVICE_LINES_ONLY",basis:"NET_SERVICE_REVENUE_AFTER_ACCEPTED_RETURNS",payable:false,totals:review.totals,items:rows.rows.map((r,i)=>({attribution:view(r),saleCompletedAt:r.completed_at.toISOString(),estimate:review.items[i]}))};
   });
   return reply.header("Cache-Control","private, no-store").send(result);
  }catch(e){return fail(e,reply);}
 });
}
