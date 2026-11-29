import type {FastifyInstance,FastifyRequest,FastifyReply} from "fastify";
import {authenticateAccessToken,AuthError,type AuthContext} from "../auth/security.js";
import {withTransaction,type DatabasePool,type DatabaseClient} from "../db.js";
import {marketplaceEnabled} from "./storefronts.js";
const path="/v1/marketplace/delivery";
const fail=(message:string,status=400,code="DELIVERY_INVALID")=>new AuthError(message,status,code);
const unavailable=()=>fail("Delivery roster unavailable",404,"DELIVERY_NOT_FOUND");
const forbidden=()=>fail("Delivery access unavailable",403,"DELIVERY_FORBIDDEN");
const conflict=()=>fail("Roster changed. Refresh before saving.",409,"DELIVERY_REVISION_CONFLICT");
const vehicles=new Set(["BICYCLE","MOTORBIKE","TRICYCLE","CAR","VAN","TRUCK","ON_FOOT"]);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function id(v:unknown){if(typeof v!=="string"||!uuid.test(v))throw fail("Valid identifier required");return v.toLowerCase();}
function object(v:unknown,keys:string[]):Record<string,unknown>{if(!v||typeof v!=="object"||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))throw fail("Invalid fields");return v as Record<string,unknown>;}
function revision(v:unknown){if(typeof v!=="number"||!Number.isSafeInteger(v)||v<0||v>2147483646)throw fail("Valid revision required");return v;}
function scope(v:unknown){const q=object(v,["businessId","branchId"]);return {b:id(q.businessId),br:id(q.branchId)};}
function enabled(){if(!marketplaceEnabled()||process.env.TRADEOS_MARKETPLACE_DELIVERY_ROSTER_ENABLED!=="true")throw unavailable();}
type Rider={id:string;staff_id:string;display_name:string;vehicle_type:string;service_area:string;enabled:boolean;availability:string;availability_expires_at:Date|null;revision:number;updated_at:Date;eligible:boolean};
const projection=`SELECT r.*,st.display_name,(st.is_active AND st.role='STAFF' AND EXISTS(SELECT 1 FROM business_memberships m JOIN app_users u ON u.id=m.user_id WHERE m.business_id=r.business_id AND m.staff_id=r.staff_id AND m.role='STAFF' AND m.status='ACTIVE' AND u.status='ACTIVE')) AS eligible FROM marketplace_delivery_riders r JOIN staff st ON st.id=r.staff_id AND st.business_id=r.business_id`;
function view(r:Rider){const available=r.enabled&&r.eligible&&r.availability==="AVAILABLE"&&!!r.availability_expires_at&&r.availability_expires_at.getTime()>Date.now();return {id:r.id,staffId:r.staff_id,displayName:r.display_name,vehicleType:r.vehicle_type,serviceArea:r.service_area,enabled:r.enabled,eligible:r.eligible,availability:available?"AVAILABLE":r.enabled&&r.eligible&&r.availability==="UNAVAILABLE"?"UNAVAILABLE":"OFF_DUTY",availabilityExpiresAt:available?r.availability_expires_at!.toISOString():null,revision:r.revision,updatedAt:r.updated_at.toISOString()};}
async function actor(c:DatabaseClient,a:AuthContext,b:string,br:string,role:"OWNER"|"STAFF"){
 const r=await c.query<{staff_id:string}>(`SELECT st.id AS staff_id FROM businesses b JOIN branches br ON br.business_id=b.id AND br.id=$2 AND br.is_active JOIN business_memberships m ON m.business_id=b.id AND m.user_id=$3 AND m.role=$4 AND m.status='ACTIVE' JOIN staff st ON st.id=m.staff_id AND st.business_id=b.id AND st.is_active AND st.role=$4 WHERE b.id=$1 AND b.status='ACTIVE' FOR SHARE OF b,br,m,st`,[b,br,a.userId,role]);
 if(r.rowCount!==1)throw forbidden();return r.rows[0]!.staff_id;
}
async function get(c:DatabaseClient,b:string,br:string,staffId:string){return (await c.query<Rider>(projection+" WHERE r.business_id=$1 AND r.branch_id=$2 AND r.staff_id=$3",[b,br,staffId])).rows[0];}
async function audit(c:DatabaseClient,b:string,br:string,staffId:string,event:string,riderId:string,revision:number){await c.query("INSERT INTO audit_events(business_id,branch_id,actor_staff_id,event_type,entity_type,entity_id,payload) VALUES($1,$2,$3,$4,'DELIVERY_RIDER',$5,$6::jsonb)",[b,br,staffId,event,riderId,JSON.stringify({revision})]);}
export function registerDeliveryRosterRoutes(app:FastifyInstance,pool:DatabasePool){
 async function handle(req:FastifyRequest,reply:FastifyReply,fn:(c:DatabaseClient,a:AuthContext)=>Promise<unknown>){
  reply.header("Cache-Control","private, no-store");
  try{enabled();const a=await authenticateAccessToken(pool,req.headers.authorization);return reply.send(await withTransaction(pool,async c=>{
   const live=await c.query("SELECT 1 FROM auth_sessions s JOIN app_users u ON u.id=s.user_id WHERE s.id=$1 AND u.id=$2 AND s.revoked_at IS NULL AND s.access_expires_at>now() AND u.status='ACTIVE' FOR SHARE OF s,u",[a.sessionId,a.userId]);if(live.rowCount!==1)throw fail("Authentication required",401,"DELIVERY_SESSION_INVALID");
   return fn(c,a);
  }));}catch(e){if(e instanceof AuthError)return reply.code(e.statusCode).send({error:e.code,message:e.message});req.log.error("Delivery roster operation failed");return reply.code(500).send({error:"DELIVERY_FAILED",message:"Delivery roster operation failed"});}
 }
 app.get(path+"/roster",(req,reply)=>handle(req,reply,async(c,a)=>{
  const {b,br}=scope(req.query);await actor(c,a,b,br,"OWNER");
  const rows=(await c.query<Rider>(projection+" WHERE r.business_id=$1 AND r.branch_id=$2 ORDER BY st.display_name,r.id LIMIT 200",[b,br])).rows;
  return {riders:rows.map(view),dispatchEnabled:false};
 }));
 app.put<{Params:{staffId:string}}>(path+"/roster/:staffId",{bodyLimit:2048},(req,reply)=>handle(req,reply,async(c,a)=>{
  const {b,br}=scope(req.query),staffId=id(req.params.staffId),owner=await actor(c,a,b,br,"OWNER"),body=object(req.body,["expectedRevision","vehicleType","serviceArea","enabled"]),expected=revision(body.expectedRevision);
  if(typeof body.vehicleType!=="string"||!vehicles.has(body.vehicleType)||typeof body.serviceArea!=="string"||!body.serviceArea.trim()||body.serviceArea.trim().length>100||typeof body.enabled!=="boolean")throw fail("Valid vehicle, service area and enabled status required");
  await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",["delivery-roster:"+b+":"+br+":"+staffId]);
  const current=(await c.query<{id:string;revision:number}>("SELECT id,revision FROM marketplace_delivery_riders WHERE business_id=$1 AND branch_id=$2 AND staff_id=$3 FOR UPDATE",[b,br,staffId])).rows[0];
  if((current?.revision??0)!==expected)throw conflict();
  const target=await c.query("SELECT id FROM staff WHERE id=$1 AND business_id=$2 AND role='STAFF' AND is_active FOR SHARE",[staffId,b]);
  if(body.enabled&&target.rowCount!==1)throw forbidden();
  if(body.enabled){const member=await c.query("SELECT m.id FROM business_memberships m JOIN app_users u ON u.id=m.user_id WHERE m.business_id=$1 AND m.staff_id=$2 AND m.role='STAFF' AND m.status='ACTIVE' AND u.status='ACTIVE' FOR SHARE OF m,u",[b,staffId]);if(member.rowCount!==1)throw forbidden();}
  if(!current&&!body.enabled)throw fail("Create an enabled rider from an active staff account first");
  const next=current?await c.query<{id:string;revision:number}>(`UPDATE marketplace_delivery_riders SET vehicle_type=$4,service_area=$5,enabled=$6,availability='OFF_DUTY',availability_expires_at=NULL,revision=revision+1,updated_at=clock_timestamp() WHERE business_id=$1 AND branch_id=$2 AND staff_id=$3 RETURNING id,revision`,[b,br,staffId,body.vehicleType,body.serviceArea.trim(),body.enabled]):await c.query<{id:string;revision:number}>(`INSERT INTO marketplace_delivery_riders(business_id,branch_id,staff_id,vehicle_type,service_area,enabled) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,revision`,[b,br,staffId,body.vehicleType,body.serviceArea.trim(),body.enabled]);
  await audit(c,b,br,owner,"DELIVERY_RIDER_ROSTER_SAVED",next.rows[0]!.id,next.rows[0]!.revision);
  return {rider:view((await get(c,b,br,staffId))!),dispatchEnabled:false};
 }));
 app.get(path+"/me",(req,reply)=>handle(req,reply,async(c,a)=>{
  const {b,br}=scope(req.query),staffId=await actor(c,a,b,br,"STAFF"),r=await get(c,b,br,staffId);
  if(!r||!r.enabled||!r.eligible)throw unavailable();return {rider:view(r),dispatchEnabled:false};
 }));
 app.post(path+"/me/availability",{bodyLimit:1024},(req,reply)=>handle(req,reply,async(c,a)=>{
  const {b,br}=scope(req.query),staffId=await actor(c,a,b,br,"STAFF"),body=object(req.body,["expectedRevision","availability"]),expected=revision(body.expectedRevision);
  if(typeof body.availability!=="string"||!["OFF_DUTY","AVAILABLE","UNAVAILABLE"].includes(body.availability))throw fail("Valid availability required");
  const r=await c.query<{id:string;revision:number}>(`UPDATE marketplace_delivery_riders SET availability=$4,availability_expires_at=CASE WHEN $4='AVAILABLE' THEN clock_timestamp()+interval '30 minutes' ELSE NULL END,revision=revision+1,updated_at=clock_timestamp() WHERE business_id=$1 AND branch_id=$2 AND staff_id=$3 AND enabled AND revision=$5 RETURNING id,revision`,[b,br,staffId,body.availability,expected]);
  if(r.rowCount!==1)throw conflict();await audit(c,b,br,staffId,"DELIVERY_RIDER_AVAILABILITY_CHANGED",r.rows[0]!.id,r.rows[0]!.revision);return {rider:view((await get(c,b,br,staffId))!),dispatchEnabled:false};
 }));
}
