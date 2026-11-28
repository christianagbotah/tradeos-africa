import {createHash} from "node:crypto";
import type {FastifyInstance,FastifyRequest,FastifyReply} from "fastify";
import {authenticateAccessToken,AuthError,type AuthContext} from "../auth/security.js";
import {withTransaction,type DatabasePool,type DatabaseClient} from "../db.js";
import {marketplaceEnabled} from "./storefronts.js";

const fail=(message:string,status=400,code="PICKUP_REQUEST_INVALID")=>new AuthError(message,status,code);
const missing=()=>fail("Pickup request unavailable",404,"PICKUP_REQUEST_NOT_FOUND");
const conflict=()=>fail("Request or published prices changed. Refresh and review before proceeding.",409,"PICKUP_REQUEST_CONFLICT");
const forbidden=()=>fail("Merchant access unavailable",403,"PICKUP_REQUEST_FORBIDDEN");
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function id(v:unknown){if(typeof v!=="string"||!uuid.test(v))throw fail("Valid identifier required");return v.toLowerCase();}
function object(v:unknown,keys:string[]):Record<string,unknown>{
 if(!v||typeof v!=="object"||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))throw fail("Invalid request fields");
 return v as Record<string,unknown>;
}
function integer(v:unknown,min:number,max:number){if(typeof v!=="number"||!Number.isSafeInteger(v)||v<min||v>max)throw fail("Invalid quantity, price or revision");return v;}
function currency(v:unknown){if(typeof v!=="string"||! /^[A-Z]{3}$/.test(v))throw fail("Valid currency required");return v;}
type OrderRow={id:string;storefront_id:string;business_id:string;branch_id:string;buyer_user_id:string;request_hash:string;storefront_name:string;locality:string;currency_code:string;subtotal_minor:string;revision:number;state:string;created_at:Date;expires_at:Date;updated_at:Date;expired:boolean};
type Line={public_unit_id:string;item_name:string;unit_label:string;quantity:number;unit_price_minor:string;line_total_minor:string};
type Selection={unitId:string;quantity:number;expectedPriceMinor:number};
type Store={id:string;business_id:string;branch_id:string;display_name:string;locality:string;currency_code:string};
const columns="r.*,r.expires_at<=now() AS expired";
async function activeSession(c:DatabaseClient,a:AuthContext){
 const r=await c.query("SELECT 1 FROM auth_sessions s JOIN app_users u ON u.id=s.user_id WHERE s.id=$1 AND u.id=$2 AND s.revoked_at IS NULL AND s.access_expires_at>now() AND u.status='ACTIVE' FOR SHARE OF s,u",[a.sessionId,a.userId]);
 if(r.rowCount!==1)throw fail("Authentication required",401,"PICKUP_SESSION_INVALID");
}
async function merchant(c:DatabaseClient,a:AuthContext,b:string,br:string){
 const r=await c.query(`SELECT 1 FROM businesses b JOIN branches br ON br.business_id=b.id AND br.id=$2 AND br.is_active
 JOIN business_memberships m ON m.business_id=b.id AND m.user_id=$3 AND m.role='OWNER' AND m.status='ACTIVE'
 JOIN staff st ON st.id=m.staff_id AND st.business_id=b.id AND st.is_active
 WHERE b.id=$1 AND b.status='ACTIVE' FOR SHARE OF b,br,m,st`,[b,br,a.userId]);
 if(r.rowCount!==1)throw forbidden();
}
async function liveStore(c:DatabaseClient,sid:string){
 const r=await c.query<Store>(`SELECT s.id,s.business_id,s.branch_id,s.display_name,s.locality,s.currency_code FROM marketplace_storefronts s
 JOIN businesses b ON b.id=s.business_id AND b.status='ACTIVE' AND b.currency_code=s.currency_code
 JOIN branches br ON br.id=s.branch_id AND br.business_id=s.business_id AND br.is_active
 WHERE s.id=$1 AND s.state='PUBLISHED' AND s.pickup FOR SHARE OF s,b,br`,[sid]);
 if(!r.rows[0])throw missing();return r.rows[0];
}
async function liveLine(c:DatabaseClient,s:Store,x:Selection):Promise<Line>{
 const r=await c.query<{id:string;item_name:string;unit_label:string;price_minor:string}>(`SELECT u.id,u.item_name,u.unit_label,u.price_minor::text
 FROM marketplace_storefront_units u JOIN catalog_items i ON i.id=u.item_id AND i.business_id=u.business_id AND i.is_active AND i.name=u.item_name AND i.kind=u.item_kind
 JOIN catalog_item_units cu ON cu.item_id=i.id AND cu.business_id=i.business_id AND cu.unit_code=u.unit_code AND cu.can_sell AND cu.unit_label=u.unit_label AND cu.default_sale_price_minor=u.price_minor
 WHERE u.storefront_id=$1 AND u.business_id=$2 AND u.id=$3 AND u.item_kind IN ('PRODUCT','PREPARED_PRODUCT') FOR SHARE OF u,i,cu`,[s.id,s.business_id,x.unitId]);
 const row=r.rows[0];if(!row||Number(row.price_minor)!==x.expectedPriceMinor)throw conflict();
 const total=BigInt(row.price_minor)*BigInt(x.quantity);if(total>BigInt(Number.MAX_SAFE_INTEGER))throw fail("Requested amount too large");
 return {public_unit_id:row.id,item_name:row.item_name,unit_label:row.unit_label,quantity:x.quantity,unit_price_minor:row.price_minor,line_total_minor:total.toString()};
}
async function lines(c:DatabaseClient,requestId:string){return (await c.query<Line>("SELECT * FROM marketplace_pickup_request_lines WHERE request_id=$1 ORDER BY public_unit_id",[requestId])).rows;}
async function view(c:DatabaseClient,r:OrderRow){
 return {id:r.id,storefrontId:r.storefront_id,storefrontName:r.storefront_name,locality:r.locality,currencyCode:r.currency_code.trim(),subtotalMinor:Number(r.subtotal_minor),revision:r.revision,
 state:r.expired&&["REQUESTED","ACKNOWLEDGED"].includes(r.state)?"EXPIRED":r.state,createdAt:r.created_at.toISOString(),expiresAt:r.expires_at.toISOString(),updatedAt:r.updated_at.toISOString(),
 lines:(await lines(c,r.id)).map(l=>({unitId:l.public_unit_id,name:l.item_name,unitLabel:l.unit_label,quantity:l.quantity,unitPriceMinor:Number(l.unit_price_minor),lineTotalMinor:Number(l.line_total_minor)})),
 fulfillment:"PICKUP_REQUEST",stockReserved:false,paymentEnabled:false,finalTotalConfirmed:false};
}
async function fetchOrder(c:DatabaseClient,oid:string,filter:string,params:string[],lock=false){
 const r=await c.query<OrderRow>("SELECT "+columns+" FROM marketplace_pickup_requests r WHERE r.id=$1 AND "+filter+(lock?" FOR UPDATE OF r":""),[oid,...params]);
 if(!r.rows[0])throw missing();return r.rows[0];
}
async function audit(c:DatabaseClient,r:OrderRow,a:AuthContext){await c.query("INSERT INTO marketplace_pickup_request_events(request_id,revision,actor_user_id,state) VALUES($1,$2,$3,$4)",[r.id,r.revision,a.userId,r.state]);}
function enabled(){if(!marketplaceEnabled()||process.env.TRADEOS_MARKETPLACE_PICKUP_REQUESTS_ENABLED!=="true")throw missing();}
export function registerPickupRequestRoutes(app:FastifyInstance,pool:DatabasePool){
 app.get("/v1/marketplace/pickup-capabilities",(_req,reply)=>{reply.header("Cache-Control","no-store");return {pickupRequestsEnabled:marketplaceEnabled()&&process.env.TRADEOS_MARKETPLACE_PICKUP_REQUESTS_ENABLED==="true"};});
 async function handle(req:FastifyRequest,reply:FastifyReply,fn:(c:DatabaseClient,a:AuthContext)=>Promise<unknown>){
  reply.header("Cache-Control","no-store");
  try{enabled();const a=await authenticateAccessToken(pool,req.headers.authorization);
   return reply.send(await withTransaction(pool,async c=>{await activeSession(c,a);return fn(c,a);}));
  }catch(e){if(e instanceof AuthError)return reply.code(e.statusCode).send({error:e.code,message:e.message});req.log.error("Pickup request operation failed");return reply.code(500).send({error:"PICKUP_REQUEST_FAILED",message:"Pickup request operation could not be completed"});}
 }
 const buyerPath="/v1/marketplace/pickup-requests",merchantPath="/v1/marketplace/merchant/pickup-requests";
 app.post(buyerPath,{bodyLimit:12000},(req,reply)=>handle(req,reply,async(c,a)=>{
  const body=object(req.body,["storefrontId","clientRequestId","currencyCode","lines"]),sid=id(body.storefrontId),key=id(body.clientRequestId),code=currency(body.currencyCode);
  if(!Array.isArray(body.lines)||body.lines.length<1||body.lines.length>20)throw fail("Choose 1 to 20 products");
  const requested=body.lines.map(v=>{const x=object(v,["unitId","quantity","expectedPriceMinor"]);return {unitId:id(x.unitId),quantity:integer(x.quantity,1,99),expectedPriceMinor:integer(x.expectedPriceMinor,0,Number.MAX_SAFE_INTEGER)};}).sort((x,y)=>x.unitId.localeCompare(y.unitId));
  if(new Set(requested.map(x=>x.unitId)).size!==requested.length||requested.reduce((n,x)=>n+x.quantity,0)>200)throw fail("Duplicate units or too many products");
  const hash=createHash("sha256").update(JSON.stringify({sid,code,requested})).digest("hex");
  await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",["marketplace-buyer:"+a.userId]);
  const existing=(await c.query<OrderRow>("SELECT "+columns+" FROM marketplace_pickup_requests r WHERE buyer_user_id=$1 AND client_request_id=$2",[a.userId,key])).rows[0];
  if(existing){if(existing.request_hash.trim()!==hash)throw conflict();return {request:await view(c,existing),replayed:true};}
  const quota=await c.query<{count:string}>("SELECT count(*)::text FROM marketplace_pickup_requests WHERE buyer_user_id=$1 AND created_at>now()-interval '24 hours'",[a.userId]);
  if(Number(quota.rows[0]!.count)>=20)throw fail("Daily pickup request limit reached",429,"PICKUP_REQUEST_LIMIT");
  const s=await liveStore(c,sid);if(s.currency_code.trim()!==code)throw conflict();
  const own=await c.query("SELECT 1 FROM business_memberships WHERE business_id=$1 AND user_id=$2 AND status='ACTIVE'",[s.business_id,a.userId]);if(own.rowCount)throw forbidden();
  const snapshot:Line[]=[];for(const x of requested)snapshot.push(await liveLine(c,s,x));
  const total=snapshot.reduce((n,x)=>n+BigInt(x.line_total_minor),0n);if(total>BigInt(Number.MAX_SAFE_INTEGER))throw fail("Requested amount too large");
  const r=(await c.query<OrderRow>(`INSERT INTO marketplace_pickup_requests(storefront_id,business_id,branch_id,buyer_user_id,client_request_id,request_hash,storefront_name,locality,currency_code,subtotal_minor)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *,false AS expired`,[sid,s.business_id,s.branch_id,a.userId,key,hash,s.display_name,s.locality,code,total.toString()])).rows[0]!;
  for(const l of snapshot)await c.query("INSERT INTO marketplace_pickup_request_lines(request_id,public_unit_id,item_name,unit_label,quantity,unit_price_minor,line_total_minor) VALUES($1,$2,$3,$4,$5,$6,$7)",[r.id,l.public_unit_id,l.item_name,l.unit_label,l.quantity,l.unit_price_minor,l.line_total_minor]);
  await audit(c,r,a);return {request:await view(c,r),replayed:false};
 }));
 app.get(buyerPath,(req,reply)=>handle(req,reply,async(c,a)=>{
  object(req.query,[]);const r=await c.query<OrderRow>("SELECT "+columns+" FROM marketplace_pickup_requests r WHERE buyer_user_id=$1 ORDER BY created_at DESC,id DESC LIMIT 50",[a.userId]);
  return {requests:await Promise.all(r.rows.map(x=>view(c,x)))};
 }));
 app.get<{Params:{requestId:string}}>(buyerPath+"/:requestId",(req,reply)=>handle(req,reply,async(c,a)=>({request:await view(c,await fetchOrder(c,id(req.params.requestId),"buyer_user_id=$2",[a.userId]))})));
 app.get(merchantPath,(req,reply)=>handle(req,reply,async(c,a)=>{
  const q=object(req.query,["businessId","branchId"]),b=id(q.businessId),br=id(q.branchId);await merchant(c,a,b,br);
  const r=await c.query<OrderRow>("SELECT "+columns+" FROM marketplace_pickup_requests r WHERE business_id=$1 AND branch_id=$2 ORDER BY (state='REQUESTED' AND expires_at>now()) DESC,created_at DESC,id DESC LIMIT 50",[b,br]);
  return {requests:await Promise.all(r.rows.map(x=>view(c,x)))};
 }));
 async function transition(c:DatabaseClient,a:AuthContext,r:OrderRow,expected:number,next:string){
  if(r.state===next&&r.revision===expected+1)return {request:await view(c,r),replayed:true};
  if(r.revision!==expected||r.expired||!["REQUESTED","ACKNOWLEDGED"].includes(r.state)||r.state===next)throw conflict();
  if(next==="ACKNOWLEDGED"){
   if(r.state!=="REQUESTED")throw conflict();const s=await liveStore(c,r.storefront_id);if(s.currency_code.trim()!==r.currency_code.trim())throw conflict();
   for(const l of await lines(c,r.id))await liveLine(c,s,{unitId:l.public_unit_id,quantity:l.quantity,expectedPriceMinor:Number(l.unit_price_minor)});
  }
  const updated=(await c.query<OrderRow>("UPDATE marketplace_pickup_requests SET state=$2,revision=revision+1,updated_at=now() WHERE id=$1 RETURNING *,false AS expired",[r.id,next])).rows[0]!;
  await audit(c,updated,a);return {request:await view(c,updated),replayed:false};
 }
 app.post<{Params:{requestId:string}}>(buyerPath+"/:requestId/cancel",{bodyLimit:1024},(req,reply)=>handle(req,reply,async(c,a)=>{
  const body=object(req.body,["expectedRevision"]),expected=integer(body.expectedRevision,1,2147483646);
  return transition(c,a,await fetchOrder(c,id(req.params.requestId),"buyer_user_id=$2",[a.userId],true),expected,"CANCELLED");
 }));
 app.post<{Params:{requestId:string}}>(merchantPath+"/:requestId/decision",{bodyLimit:1024},(req,reply)=>handle(req,reply,async(c,a)=>{
  const q=object(req.query,["businessId","branchId"]),b=id(q.businessId),br=id(q.branchId);await merchant(c,a,b,br);
  const body=object(req.body,["expectedRevision","decision"]),expected=integer(body.expectedRevision,1,2147483646);
  if(body.decision!=="ACKNOWLEDGED"&&body.decision!=="DECLINED")throw fail("Choose a valid decision");
  return transition(c,a,await fetchOrder(c,id(req.params.requestId),"business_id=$2 AND branch_id=$3",[b,br],true),expected,body.decision);
 }));
}
