import type {FastifyInstance,FastifyRequest,FastifyReply} from "fastify";
import {authenticateAccessToken,AuthError} from "../auth/security.js";
import {withTransaction,type DatabaseClient,type DatabasePool} from "../db.js";
import {PlatformAdminError,type PlatformAdminContext} from "../platform-admin/security.js";
import {publicStockAvailability} from "./stock-availability.js";

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const categories=new Set(["FOOD","GROCERIES","ELECTRICAL","ELECTRONICS","CAR_WASH","LAUNDRY","SALON","HARDWARE","REPAIRS","OTHER"]);
const invalid=(m:string)=>new AuthError(m,400,"MARKETPLACE_INVALID");
const denied=()=>new AuthError("Storefront access unavailable",403,"MARKETPLACE_FORBIDDEN");
const stale=()=>new AuthError("Storefront changed. Refresh before continuing.",409,"MARKETPLACE_REVISION_CONFLICT");
const missing=()=>new AuthError("Storefront unavailable",404,"MARKETPLACE_NOT_FOUND");
export function marketplaceEnabled(){return process.env.TRADEOS_MARKETPLACE_ENABLED==="true";}
function enabled(){if(!marketplaceEnabled())throw missing();}
function id(v:unknown){if(typeof v!=="string"||!uuid.test(v))throw invalid("Valid identifier required");return v.toLowerCase();}
function text(v:unknown,max:number,optional=false){
 if(optional&&v===undefined)return "";
 if(typeof v!=="string"||v.length>max||(!optional&&!v.trim())||/[\u0000-\u001f\u007f]/.test(v))throw invalid("Invalid text");
 return v.trim();
}
function coordinate(v:unknown,max:number){
 if(typeof v!=="number"||!Number.isFinite(v)||Math.abs(v)>max)throw invalid("Invalid coordinates");
 return v;
}
function version(v:unknown){if(typeof v!=="number"||!Number.isSafeInteger(v)||v<0||v>=2147483647)throw invalid("Valid revision required");return v;}
function bool(v:unknown){if(typeof v!=="boolean")throw invalid("Choose fulfillment options");return v;}
function object(v:unknown,keys:string[]):Record<string,unknown>{
 if(!v||typeof v!=="object"||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))throw invalid("Invalid request fields");
 return v as Record<string,unknown>;
}
type Row={id:string;business_id:string;branch_id:string;display_name:string;category:string;locality:string;description:string;currency_code:string;pickup:boolean;delivery:boolean;visit:boolean;revision:number;state:string;updated_at:Date;public_latitude:number|null;public_longitude:number|null};
type Unit={id:string;item_id:string;unit_code:string;item_name:string;unit_label:string;item_kind:string;price_minor:string};
const cols="s.id,s.business_id,s.branch_id,s.display_name,s.category,s.locality,s.description,s.currency_code,s.pickup,s.delivery,s.visit,s.revision,s.state,s.updated_at,s.public_latitude,s.public_longitude";
function project(r:Row){return {id:r.id,name:r.display_name,category:r.category,locality:r.locality,description:r.description,currencyCode:r.currency_code.trim(),pickup:r.pickup,delivery:r.delivery,visit:r.visit,updatedAt:r.updated_at.toISOString()};}
function unit(r:Unit){return {id:r.id,name:r.item_name,unitLabel:r.unit_label,kind:r.item_kind,priceMinor:Number(r.price_minor)};}
function privateUnit(r:Unit){return {...unit(r),itemId:r.item_id,unitCode:r.unit_code};}
async function owner(c:DatabaseClient,business:string,branch:string,user:string){
 const r=await c.query<{currency_code:string}>(`SELECT b.currency_code FROM businesses b
 JOIN branches br ON br.business_id=b.id AND br.id=$2 AND br.is_active
 JOIN business_memberships m ON m.business_id=b.id AND m.user_id=$3 AND m.role='OWNER' AND m.status='ACTIVE'
 JOIN staff st ON st.id=m.staff_id AND st.business_id=b.id AND st.is_active
 JOIN app_users u ON u.id=m.user_id AND u.status='ACTIVE'
 WHERE b.id=$1 AND b.status='ACTIVE' FOR SHARE OF b,br,m,st,u`,[business,branch,user]);
 if(r.rowCount!==1)throw denied();return r.rows[0]!.currency_code.trim();
}
async function read(c:DatabaseClient,business:string,branch:string,lock=false){
 const r=await c.query<Row>("SELECT "+cols+" FROM marketplace_storefronts s WHERE s.business_id=$1 AND s.branch_id=$2"+(lock?" FOR UPDATE OF s":""),[business,branch]);
 return r.rows[0]??null;
}
async function units(c:DatabaseClient,id:string,live=false){
 const r=await c.query<Unit>(`SELECT u.id,u.item_id,u.unit_code,u.item_name,u.unit_label,u.item_kind,u.price_minor::text FROM marketplace_storefront_units u
 JOIN marketplace_storefronts s ON s.id=u.storefront_id
 ${live?`JOIN catalog_items i ON i.id=u.item_id AND i.business_id=s.business_id AND i.is_active AND i.name=u.item_name AND i.kind=u.item_kind
 JOIN catalog_item_units cu ON cu.item_id=i.id AND cu.business_id=s.business_id AND cu.unit_code=u.unit_code AND cu.can_sell AND cu.unit_label=u.unit_label AND cu.default_sale_price_minor=u.price_minor`:""}
 WHERE u.storefront_id=$1 ORDER BY u.item_name,u.unit_label,u.id LIMIT 100`,[id]);
 return r.rows;
}
async function merchantView(c:DatabaseClient,r:Row|null){return r?{...project(r),revision:r.revision,state:r.state,location:r.public_latitude===null||r.public_longitude===null?null:{latitude:r.public_latitude,longitude:r.public_longitude},units:(await units(c,r.id)).map(privateUnit)}:null;}
async function audit(c:DatabaseClient,r:Row,event:string,merchant:string|null,admin:string|null,reason=""){
 await c.query("INSERT INTO marketplace_storefront_audit(storefront_id,revision,event_type,merchant_user_id,platform_user_id,reason) VALUES($1,$2,$3,$4,$5,$6)",[r.id,r.revision,event,merchant,admin,reason]);
}
async function merchantScope(req:FastifyRequest,pool:DatabasePool,fn:(c:DatabaseClient,b:string,br:string,u:string,currency:string)=>Promise<unknown>){
 enabled();const auth=await authenticateAccessToken(pool,req.headers.authorization);
 const q=object(req.query,["businessId","branchId"]),b=id(q.businessId),br=id(q.branchId);
 return withTransaction(pool,async c=>fn(c,b,br,auth.userId,await owner(c,b,br,auth.userId)));
}
export function registerMarketplaceRoutes(app:FastifyInstance,pool:DatabasePool){
 async function handle(req:FastifyRequest,reply:FastifyReply,fn:()=>Promise<unknown>){
  reply.header("Cache-Control","no-store");
  try{return reply.send(await fn());}
  catch(e){if(e instanceof AuthError)return reply.code(e.statusCode).send({error:e.code,message:e.message});
   req.log.error("Marketplace operation failed");return reply.code(500).send({error:"MARKETPLACE_FAILED",message:"Marketplace operation could not be completed"});}
 }
 app.get("/v1/marketplace/merchant/storefront",(req,reply)=>handle(req,reply,()=>merchantScope(req,pool,async(c,b,br)=>({storefront:await merchantView(c,await read(c,b,br))}))));
 app.put("/v1/marketplace/merchant/storefront",{bodyLimit:24000},(req,reply)=>handle(req,reply,()=>merchantScope(req,pool,async(c,b,br,u,currency)=>{
  const data=object(req.body,["expectedRevision","name","category","locality","description","pickup","delivery","visit","units","submitForReview","location"]);
  const expected=version(data.expectedRevision),name=text(data.name,100),category=text(data.category,30),locality=text(data.locality,100),description=text(data.description,500,true);
  if(!categories.has(category))throw invalid("Select a category");
  const pickup=bool(data.pickup),delivery=bool(data.delivery),visit=bool(data.visit),submit=bool(data.submitForReview);
  if(!pickup&&!delivery&&!visit)throw invalid("Choose at least one fulfillment option");
  if(!Array.isArray(data.units)||data.units.length>100||(submit&&data.units.length===0))throw invalid("Select up to 100 sellable units");
  const chosen=data.units.map(value=>{const x=object(value,["itemId","unitCode"]);return {itemId:id(x.itemId),unitCode:text(x.unitCode,80)};});
  if(new Set(chosen.map(x=>x.itemId+":"+x.unitCode)).size!==chosen.length)throw invalid("Duplicate unit");
  await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",["marketplace-storefront:"+br]);
  const existing=await read(c,b,br,true);
  if((existing?.revision??0)!==expected)throw stale();
  const snapshots:Unit[]=[];
  for(const x of chosen){
   const r=await c.query<Unit>(`SELECT cu.id,i.id AS item_id,cu.unit_code,i.name AS item_name,cu.unit_label,i.kind AS item_kind,cu.default_sale_price_minor::text AS price_minor
     FROM catalog_items i JOIN catalog_item_units cu ON cu.item_id=i.id AND cu.business_id=i.business_id
     WHERE i.business_id=$1 AND i.id=$2 AND i.is_active AND cu.unit_code=$3 AND cu.can_sell AND cu.default_sale_price_minor BETWEEN 0 AND 9007199254740991
     FOR SHARE OF i,cu`,[b,x.itemId,x.unitCode]);
   if(r.rowCount!==1)throw invalid("A selected unit is unavailable in this catalog");snapshots.push(r.rows[0]!);
  }
  let latitude:number|null=null,longitude:number|null=null;
  if(data.location!==undefined&&data.location!==null){
   const loc=object(data.location,["latitude","longitude","publicLocationConsent"]);
   if(loc.publicLocationConsent!==true)throw invalid("Explicit public pickup-area consent is required");
   latitude=coordinate(loc.latitude,90);longitude=coordinate(loc.longitude,180);
   // Public discovery uses approximate pickup-area coordinates (~110m), not a home address.
   latitude=Math.round(latitude*1000)/1000;longitude=Math.round(longitude*1000)/1000;
  }
  const state=submit?"PENDING":"DRAFT";
  const r=await c.query<Row>(`INSERT INTO marketplace_storefronts(business_id,branch_id,display_name,category,locality,description,currency_code,pickup,delivery,visit,revision,state,public_latitude,public_longitude)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
    ON CONFLICT(branch_id) DO UPDATE SET display_name=EXCLUDED.display_name,category=EXCLUDED.category,locality=EXCLUDED.locality,
    description=EXCLUDED.description,currency_code=EXCLUDED.currency_code,pickup=EXCLUDED.pickup,delivery=EXCLUDED.delivery,visit=EXCLUDED.visit,
    revision=EXCLUDED.revision,state=EXCLUDED.state,public_latitude=EXCLUDED.public_latitude,public_longitude=EXCLUDED.public_longitude,updated_at=now()
    WHERE marketplace_storefronts.business_id=EXCLUDED.business_id RETURNING *`,[b,br,name,category,locality,description,currency,pickup,delivery,visit,expected+1,state,latitude,longitude]);
  if(r.rowCount!==1)throw stale();const row=r.rows[0]!;
  await c.query("DELETE FROM marketplace_storefront_units WHERE storefront_id=$1",[row.id]);
  for(const x of snapshots)await c.query("INSERT INTO marketplace_storefront_units(storefront_id,item_id,unit_code,item_name,unit_label,item_kind,price_minor,business_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",[row.id,x.item_id,x.unit_code,x.item_name,x.unit_label,x.item_kind,x.price_minor,b]);
  await audit(c,row,submit?"SUBMITTED":"DRAFT_SAVED",u,null);
  return {storefront:await merchantView(c,row)};
 })));
 app.post("/v1/marketplace/merchant/storefront/pause",{bodyLimit:1024},(req,reply)=>handle(req,reply,()=>merchantScope(req,pool,async(c,b,br,u)=>{
  const expected=version(object(req.body,["expectedRevision"]).expectedRevision);
  const row=await read(c,b,br,true);if(!row)throw missing();if(row.revision!==expected)throw stale();
  const updated=(await c.query<Row>("UPDATE marketplace_storefronts SET state='PAUSED',revision=revision+1,updated_at=now() WHERE id=$1 RETURNING *",[row.id])).rows[0]!;
  await audit(c,updated,"PAUSED",u,null);return {storefront:await merchantView(c,updated)};
 })));
 // Public endpoints never expose internal tenant/branch/item IDs, exact private
 // addresses, customer/contact data, costs, raw base-stock balances or payment details.
 const publicFrom=" FROM marketplace_storefronts s JOIN businesses b ON b.id=s.business_id AND b.status='ACTIVE' AND b.currency_code=s.currency_code JOIN branches br ON br.id=s.branch_id AND br.business_id=s.business_id AND br.is_active WHERE s.state='PUBLISHED'";
 app.get("/v1/marketplace/storefronts",(req,reply)=>handle(req,reply,async()=>{
  enabled();const q=object(req.query,["category","locality","after","search"]);
  const category=q.category===undefined?null:text(q.category,30);if(category&&!categories.has(category))throw invalid("Unknown category");
  const locality=q.locality===undefined?null:text(q.locality,100);const after=q.after===undefined?null:id(q.after);const search=q.search===undefined?null:text(q.search,100);
  const r=await pool.query<Row>("SELECT "+cols+publicFrom+` AND ($1::text IS NULL OR s.category=$1) AND ($2::text IS NULL OR lower(s.locality)=lower($2))
   AND ($3::uuid IS NULL OR s.id>$3) AND ($4::text IS NULL OR strpos(lower(s.display_name),lower($4))>0 OR EXISTS(SELECT 1 FROM marketplace_storefront_units u JOIN catalog_items i ON i.id=u.item_id AND i.business_id=s.business_id AND i.is_active AND i.name=u.item_name AND i.kind=u.item_kind JOIN catalog_item_units cu ON cu.item_id=i.id AND cu.business_id=s.business_id AND cu.unit_code=u.unit_code AND cu.can_sell AND cu.default_sale_price_minor=u.price_minor AND cu.unit_label=u.unit_label WHERE u.storefront_id=s.id AND strpos(lower(u.item_name),lower($4))>0))
   ORDER BY s.id LIMIT 51`,[category,locality,after,search]);
  return {storefronts:r.rows.slice(0,50).map(project),nextCursor:r.rows.length>50?r.rows[49]!.id:null};
 }));
 // Coordinates are provided only in a POST body, never persisted or reflected.
 // Approximate straight-line proximity is not road distance or a delivery quote.
 app.post("/v1/marketplace/nearby",{bodyLimit:2048},(req,reply)=>handle(req,reply,async()=>{
  enabled();const q=object(req.body,["latitude","longitude","radiusKm","category","search"]);
  const lat=coordinate(q.latitude,90),lon=coordinate(q.longitude,180);
  const radius=q.radiusKm;if(typeof radius!=="number"||!Number.isFinite(radius)||radius<1||radius>25)throw invalid("Choose a radius from 1 to 25 km");
  const cat=q.category===undefined?null:text(q.category,30);if(cat&&!categories.has(cat))throw invalid("Unknown category");
  const term=q.search===undefined?null:text(q.search,100);
  const r=await pool.query<Row&{distance_km:number}>(`WITH candidates AS (
    SELECT ${cols}, 6371.0088*2*asin(sqrt(least(1.0,
      power(sin(radians((s.public_latitude-$1::float8)/2)),2)+cos(radians($1::float8))*cos(radians(s.public_latitude))*
      power(sin(radians((s.public_longitude-$2::float8)/2)),2)))) AS distance_km
    ${publicFrom} AND s.public_latitude BETWEEN $1::float8-$3::float8/110.0 AND $1::float8+$3::float8/110.0
    AND s.public_longitude IS NOT NULL
    AND ($4::text IS NULL OR s.category=$4)
    AND ($5::text IS NULL OR strpos(lower(s.display_name),lower($5))>0 OR EXISTS(
      SELECT 1 FROM marketplace_storefront_units u JOIN catalog_items i ON i.id=u.item_id AND i.business_id=s.business_id AND i.is_active AND i.name=u.item_name AND i.kind=u.item_kind
      JOIN catalog_item_units cu ON cu.item_id=i.id AND cu.business_id=s.business_id AND cu.unit_code=u.unit_code AND cu.can_sell AND cu.default_sale_price_minor=u.price_minor AND cu.unit_label=u.unit_label
      WHERE u.storefront_id=s.id AND strpos(lower(u.item_name),lower($5))>0)))
    SELECT * FROM candidates WHERE distance_km<=$3::float8 ORDER BY distance_km,id LIMIT 50`,[lat,lon,radius,cat,term]);
  return {storefronts:r.rows.map(row=>({...project(row),distanceKm:Math.round(row.distance_km*2)/2})),nextCursor:null,distanceType:"APPROXIMATE_STRAIGHT_LINE"};
 }));
 app.get<{Params:{storefrontId:string}}>("/v1/marketplace/storefronts/:storefrontId",(req,reply)=>handle(req,reply,async()=>{
  enabled();const storefront=id(req.params.storefrontId);
  return withTransaction(pool,async c=>{
   await c.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
   const r=await c.query<Row>("SELECT "+cols+publicFrom+" AND s.id=$1",[storefront]);if(!r.rows[0])throw missing();
   const store=r.rows[0],menu=await units(c,storefront,true),stock=await publicStockAvailability(c,store,menu.filter(u=>u.item_kind!=="SERVICE").map(u=>u.id));
   return {storefront:project(store),units:menu.map(u=>({...unit(u),availableQuantity:stock.get(u.id)??null})),availability:"CONFIRM_WITH_VENDOR",orderingEnabled:false};
  });
 }));
}
async function reviewer(c:DatabaseClient,actor:PlatformAdminContext){
 const r=await c.query("SELECT 1 FROM platform_users p JOIN platform_admin_sessions s ON s.platform_user_id=p.id WHERE p.id=$1 AND p.role IN ('SUPER_ADMIN','PLATFORM_ADMIN') AND p.is_active AND s.id=$2 AND s.revoked_at IS NULL AND s.expires_at>now() AND s.last_used_at>now()-interval '30 minutes' FOR SHARE OF p,s",[actor.id,actor.sessionId]);
 if(r.rowCount!==1)throw new PlatformAdminError("Storefront reviewer role required",403,"ADMIN_MARKETPLACE_FORBIDDEN");
}
export async function listStorefrontReviews(pool:DatabasePool,actor:PlatformAdminContext){
 enabled();return withTransaction(pool,async c=>{await reviewer(c,actor);
 const r=await c.query<Row>("SELECT "+cols+" FROM marketplace_storefronts s WHERE state='PENDING' ORDER BY updated_at,id LIMIT 50");
 return {storefronts:await Promise.all(r.rows.map(async row=>({...await merchantView(c,row),businessId:row.business_id,branchId:row.branch_id})))};});
}
export async function reviewStorefront(pool:DatabasePool,actor:PlatformAdminContext,storefrontId:unknown,body:unknown){
 enabled();const sid=id(storefrontId),data=object(body,["expectedRevision","decision","reason"]),expected=version(data.expectedRevision),reason=text(data.reason,300);
 if(reason.length<10||(data.decision!=="APPROVED"&&data.decision!=="REJECTED"))throw invalid("Review decision and reason required");
 return withTransaction(pool,async c=>{
  await reviewer(c,actor);
  const r=await c.query<Row>("SELECT "+cols+" FROM marketplace_storefronts s WHERE s.id=$1 FOR UPDATE OF s",[sid]);const row=r.rows[0];
  if(!row)throw missing();if(row.revision!==expected||row.state!=="PENDING")throw stale();
  if(data.decision==="APPROVED"){
   const active=await c.query("SELECT 1 FROM businesses b JOIN branches br ON br.business_id=b.id WHERE b.id=$1 AND br.id=$2 AND b.status='ACTIVE' AND br.is_active AND b.currency_code=$3 FOR SHARE OF b,br",[row.business_id,row.branch_id,row.currency_code]);
   const snapshot=await units(c,sid),current=await units(c,sid,true);
   if(active.rowCount!==1||!snapshot.length||current.length!==snapshot.length)throw stale();
  }
  const updated=(await c.query<Row>("UPDATE marketplace_storefronts SET state=$2,revision=revision+1,updated_at=now() WHERE id=$1 RETURNING *",[sid,data.decision==="APPROVED"?"PUBLISHED":"REJECTED"])).rows[0]!;
  await audit(c,updated,String(data.decision),null,actor.id,reason);return {storefront:await merchantView(c,updated)};
 });
}
