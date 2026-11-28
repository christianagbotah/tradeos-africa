import {createHash,randomUUID} from "node:crypto";
import type {FastifyInstance,FastifyRequest,FastifyReply} from "fastify";
import {authenticateAccessToken,AuthError,type AuthContext} from "../auth/security.js";
import {withTransaction,type DatabasePool,type DatabaseClient} from "../db.js";
import {marketplaceEnabled} from "./storefronts.js";
import {UnitConverter} from "@tradeos/domain";
import {quantityUnits} from "../commerce/valuation.js";
import {MarketplaceStockConflict,planPickupStock,stockDecimal,lockPickupCatalog} from "./stock-availability.js";
import {applySaleMutationInTransaction,SaleMutationError,type SaleMutationPayload} from "../commerce/sales.js";
import {CashbookError} from "../commerce/cashbook.js";
import {PriceRuleError} from "../commerce/price-rules.js";
import {ShiftSalePolicyError} from "../operations/shift-sale-policy.js";

const fail=(message:string,status=400,code="PICKUP_REQUEST_INVALID")=>new AuthError(message,status,code);
const missing=()=>fail("Pickup request unavailable",404,"PICKUP_REQUEST_NOT_FOUND");
const conflict=()=>fail("Request or published prices changed. Refresh and review before proceeding.",409,"PICKUP_REQUEST_CONFLICT");
// Only emitted after checking that this buyer/key has never created a request.
// A previously accepted key must replay, never be treated as a fresh rejection.
const listingChanged=()=>fail("Published prices or shop availability changed. No request was created. Review the current shop menu before ordering again.",409,"MARKETPLACE_LISTING_CHANGED");
const forbidden=()=>fail("Merchant access unavailable",403,"PICKUP_REQUEST_FORBIDDEN");
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function id(v:unknown){if(typeof v!=="string"||!uuid.test(v))throw fail("Valid identifier required");return v.toLowerCase();}
function object(v:unknown,keys:string[]):Record<string,unknown>{
 if(!v||typeof v!=="object"||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))throw fail("Invalid request fields");
 return v as Record<string,unknown>;
}
function integer(v:unknown,min:number,max:number){if(typeof v!=="number"||!Number.isSafeInteger(v)||v<min||v>max)throw fail("Invalid quantity, price or revision");return v;}
function currency(v:unknown){if(typeof v!=="string"||! /^[A-Z]{3}$/.test(v))throw fail("Valid currency required");return v;}
type OrderRow={id:string;storefront_id:string;business_id:string;branch_id:string;buyer_user_id:string;request_hash:string;storefront_name:string;locality:string;currency_code:string;subtotal_minor:string;revision:number;state:string;created_at:Date;expires_at:Date;updated_at:Date;expired:boolean;stock_hold_expires_at:Date|null};
type Line={public_unit_id:string;item_name:string;unit_label:string;quantity:number;unit_price_minor:string;line_total_minor:string};
type Selection={unitId:string;quantity:number;expectedPriceMinor:number};
type Store={id:string;business_id:string;branch_id:string;display_name:string;locality:string;currency_code:string};
const columns="r.*,(r.expires_at<=clock_timestamp() OR (r.stock_hold_expires_at IS NOT NULL AND r.stock_hold_expires_at<=clock_timestamp())) AS expired";
async function activeSession(c:DatabaseClient,a:AuthContext){
 const r=await c.query("SELECT 1 FROM auth_sessions s JOIN app_users u ON u.id=s.user_id WHERE s.id=$1 AND u.id=$2 AND s.revoked_at IS NULL AND s.access_expires_at>now() AND u.status='ACTIVE' FOR SHARE OF s,u",[a.sessionId,a.userId]);
 if(r.rowCount!==1)throw fail("Authentication required",401,"PICKUP_SESSION_INVALID");
}
async function merchant(c:DatabaseClient,a:AuthContext,b:string,br:string){
 const r=await c.query<{staff_id:string;membership_id:string}>(`SELECT st.id AS staff_id,m.id AS membership_id FROM businesses b JOIN branches br ON br.business_id=b.id AND br.id=$2 AND br.is_active
 JOIN business_memberships m ON m.business_id=b.id AND m.user_id=$3 AND m.role='OWNER' AND m.status='ACTIVE'
 JOIN staff st ON st.id=m.staff_id AND st.business_id=b.id AND st.is_active
 WHERE b.id=$1 AND b.status='ACTIVE' FOR SHARE OF b,br,m,st`,[b,br,a.userId]);
 if(r.rowCount!==1)throw forbidden();return r.rows[0]!;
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
async function view(c:DatabaseClient,r:OrderRow,merchantView=false){
 const active=!!r.stock_hold_expires_at&&["REQUESTED","ACKNOWLEDGED"].includes(r.state)&&!r.expired&&(await c.query("SELECT 1 FROM marketplace_pickup_requests WHERE id=$1 AND revision=$2 AND state IN ('REQUESTED','ACKNOWLEDGED') AND stock_hold_expires_at>clock_timestamp() AND expires_at>clock_timestamp()",[r.id,r.revision])).rowCount===1;
 const completion=r.state==="COMPLETED"?(await c.query<{amount_minor:string;received_at:Date;sale_id:string}>("SELECT amount_minor,received_at,sale_id FROM marketplace_pickup_completions WHERE request_id=$1 AND business_id=$2 AND branch_id=$3",[r.id,r.business_id,r.branch_id])).rows[0]:undefined;
 return {id:r.id,storefrontId:r.storefront_id,storefrontName:r.storefront_name,locality:r.locality,currencyCode:r.currency_code.trim(),subtotalMinor:Number(r.subtotal_minor),revision:r.revision,
 state:r.expired&&["REQUESTED","ACKNOWLEDGED"].includes(r.state)?"EXPIRED":r.state,createdAt:r.created_at.toISOString(),expiresAt:r.expires_at.toISOString(),updatedAt:r.updated_at.toISOString(),
 lines:(await lines(c,r.id)).map(l=>({unitId:l.public_unit_id,name:l.item_name,unitLabel:l.unit_label,quantity:l.quantity,unitPriceMinor:Number(l.unit_price_minor),lineTotalMinor:Number(l.line_total_minor)})),
 fulfillment:"PICKUP_REQUEST",stockReserved:active,stockHoldExpiresAt:r.stock_hold_expires_at?.toISOString()??null,paymentEnabled:false,finalTotalConfirmed:!!completion,...(completion?{collection:{method:"CASH",amountMinor:Number(completion.amount_minor),receivedAt:completion.received_at.toISOString()},...(merchantView?{merchantSaleId:completion.sale_id}:{})}:{})};
}
async function fetchOrder(c:DatabaseClient,oid:string,filter:string,params:string[],lock=false){
 const r=await c.query<OrderRow>("SELECT "+columns+" FROM marketplace_pickup_requests r WHERE r.id=$1 AND "+filter+(lock?" FOR UPDATE OF r":""),[oid,...params]);
 if(!r.rows[0])throw missing();return r.rows[0];
}
async function recordMarketplaceEvent(c:DatabaseClient,r:OrderRow,eventType:string){
 await c.query("INSERT INTO outbox_events(business_id,branch_id,aggregate_type,aggregate_id,event_type,payload,occurred_at) VALUES($1,$2,'MARKETPLACE_PICKUP_REQUEST',$3,$4,$5::jsonb,now())",[r.business_id,r.branch_id,r.id,eventType,JSON.stringify({revision:r.revision})]);
}
async function audit(c:DatabaseClient,r:OrderRow,a:AuthContext){await c.query("INSERT INTO marketplace_pickup_request_events(request_id,revision,actor_user_id,state) VALUES($1,$2,$3,$4)",[r.id,r.revision,a.userId,r.state]);await recordMarketplaceEvent(c,r,"MARKETPLACE_PICKUP_"+r.state);}
function enabled(){if(!marketplaceEnabled()||process.env.TRADEOS_MARKETPLACE_PICKUP_REQUESTS_ENABLED!=="true")throw missing();}
export function registerPickupRequestRoutes(app:FastifyInstance,pool:DatabasePool){
 app.get("/v1/marketplace/pickup-capabilities",(_req,reply)=>{reply.header("Cache-Control","no-store");return {pickupRequestsEnabled:marketplaceEnabled()&&process.env.TRADEOS_MARKETPLACE_PICKUP_REQUESTS_ENABLED==="true"};});
 async function handle(req:FastifyRequest,reply:FastifyReply,fn:(c:DatabaseClient,a:AuthContext)=>Promise<unknown>){
  reply.header("Cache-Control","no-store");
  try{enabled();const a=await authenticateAccessToken(pool,req.headers.authorization);
   return reply.send(await withTransaction(pool,async c=>{await activeSession(c,a);return fn(c,a);}));
  }catch(e){if(e instanceof MarketplaceStockConflict)return reply.code(409).send({error:"MARKETPLACE_STOCK_CHANGED",message:e.message,stockChanges:e.stockChanges});if(e instanceof AuthError)return reply.code(e.statusCode).send({error:e.code,message:e.message});if(e instanceof SaleMutationError||e instanceof CashbookError||e instanceof PriceRuleError||e instanceof ShiftSalePolicyError)return reply.code(409).send({error:e.code,message:e.message});req.log.error("Pickup request operation failed");return reply.code(500).send({error:"PICKUP_REQUEST_FAILED",message:"Pickup request operation could not be completed"});}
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
  let s:Store;try{s=await liveStore(c,sid);}catch(e){if(e instanceof AuthError&&e.code==="PICKUP_REQUEST_NOT_FOUND")throw listingChanged();throw e;}
  if(s.currency_code.trim()!==code)throw listingChanged();
  const own=await c.query("SELECT 1 FROM business_memberships WHERE business_id=$1 AND user_id=$2 AND status='ACTIVE'",[s.business_id,a.userId]);if(own.rowCount)throw forbidden();
  const planned=await planPickupStock(c,s,requested);
  const snapshot:Line[]=[];try{for(const x of requested)snapshot.push(await liveLine(c,s,x));}catch(e){if(e instanceof AuthError&&e.code==="PICKUP_REQUEST_CONFLICT")throw listingChanged();throw e;}
  const total=snapshot.reduce((n,x)=>n+BigInt(x.line_total_minor),0n);if(total>BigInt(Number.MAX_SAFE_INTEGER))throw fail("Requested amount too large");
  const r=(await c.query<OrderRow>(`INSERT INTO marketplace_pickup_requests(storefront_id,business_id,branch_id,buyer_user_id,client_request_id,request_hash,storefront_name,locality,currency_code,subtotal_minor,expires_at,stock_hold_expires_at)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,statement_timestamp()+interval '30 minutes',statement_timestamp()+interval '30 minutes') RETURNING *,false AS expired`,[sid,s.business_id,s.branch_id,a.userId,key,hash,s.display_name,s.locality,code,total.toString()])).rows[0]!;
  for(const l of snapshot)await c.query("INSERT INTO marketplace_pickup_request_lines(request_id,public_unit_id,item_name,unit_label,quantity,unit_price_minor,line_total_minor) VALUES($1,$2,$3,$4,$5,$6,$7)",[r.id,l.public_unit_id,l.item_name,l.unit_label,l.quantity,l.unit_price_minor,l.line_total_minor]);
  for(const item of planned.holds)await c.query("INSERT INTO marketplace_stock_holds(request_id,business_id,branch_id,item_id,stock_unit_code,quantity) VALUES($1,$2,$3,$4,$5,$6)",[r.id,s.business_id,s.branch_id,item.itemId,item.unit,stockDecimal(item.quantity)]);
  for(const output of planned.recipeOutputs)await c.query("INSERT INTO marketplace_pickup_recipe_outputs(request_id,business_id,branch_id,output_item_id) VALUES($1,$2,$3,$4)",[r.id,s.business_id,s.branch_id,output]);
  await audit(c,r,a);const result=await view(c,r);if(!result.stockReserved)throw conflict();return {request:result,replayed:false};
 }));
 app.get(buyerPath,(req,reply)=>handle(req,reply,async(c,a)=>{
  object(req.query,[]);const r=await c.query<OrderRow>("SELECT "+columns+" FROM marketplace_pickup_requests r WHERE buyer_user_id=$1 ORDER BY created_at DESC,id DESC LIMIT 50",[a.userId]);
  return {requests:await Promise.all(r.rows.map(x=>view(c,x)))};
 }));
 app.get<{Params:{clientRequestId:string}}>(buyerPath+"/by-client-request/:clientRequestId",(req,reply)=>handle(req,reply,async(c,a)=>{
  object(req.query,[]);const key=id(req.params.clientRequestId);
  const r=(await c.query<OrderRow>("SELECT "+columns+" FROM marketplace_pickup_requests r WHERE buyer_user_id=$1 AND client_request_id=$2",[a.userId,key])).rows[0];
  return {request:r?await view(c,r):null};
 }));
 app.get<{Params:{requestId:string}}>(buyerPath+"/:requestId",(req,reply)=>handle(req,reply,async(c,a)=>({request:await view(c,await fetchOrder(c,id(req.params.requestId),"buyer_user_id=$2",[a.userId]))})));
 app.get(merchantPath,(req,reply)=>handle(req,reply,async(c,a)=>{
  const q=object(req.query,["businessId","branchId"]),b=id(q.businessId),br=id(q.branchId);await merchant(c,a,b,br);
  const r=await c.query<OrderRow>("SELECT "+columns+" FROM marketplace_pickup_requests r WHERE business_id=$1 AND branch_id=$2 ORDER BY (state='REQUESTED' AND expires_at>now()) DESC,created_at DESC,id DESC LIMIT 50",[b,br]);
  return {requests:await Promise.all(r.rows.map(x=>view(c,x,true))),stockHoldsEnabled:false,cashCollectionEnabled:process.env.TRADEOS_MARKETPLACE_CASH_COLLECTION_ENABLED==="true"};
 }));
 app.get(merchantPath+"/summary",(req,reply)=>handle(req,reply,async(c,a)=>{
  const q=object(req.query,["businessId","branchId"]),b=id(q.businessId),br=id(q.branchId);await merchant(c,a,b,br);
  const result=(await c.query<{pending_count:number;checked_at:Date}>(`SELECT count(*)::int AS pending_count,clock_timestamp() AS checked_at FROM marketplace_pickup_requests
   WHERE business_id=$1 AND branch_id=$2 AND state='REQUESTED' AND expires_at>clock_timestamp() AND stock_hold_expires_at>clock_timestamp()`,[b,br])).rows[0]!;
  return {businessId:b,branchId:br,pendingCount:result.pending_count,checkedAt:result.checked_at.toISOString()};
 }));
 async function transition(c:DatabaseClient,a:AuthContext,r:OrderRow,expected:number,next:string){
  if(r.state===next&&r.revision===expected+1)return {request:await view(c,r),replayed:true};
  if(r.revision!==expected||r.expired||!["REQUESTED","ACKNOWLEDGED"].includes(r.state)||r.state===next)throw conflict();
  if(next==="ACKNOWLEDGED"){
   if(r.state!=="REQUESTED"||!r.stock_hold_expires_at)throw conflict();const s=await liveStore(c,r.storefront_id);if(s.currency_code.trim()!==r.currency_code.trim())throw conflict();
   for(const l of await lines(c,r.id))await liveLine(c,s,{unitId:l.public_unit_id,quantity:l.quantity,expectedPriceMinor:Number(l.unit_price_minor)});
  }
  const updated=(await c.query<OrderRow>("UPDATE marketplace_pickup_requests SET state=$2,revision=revision+1,updated_at=now() WHERE id=$1 AND expires_at>clock_timestamp() AND (stock_hold_expires_at IS NULL OR stock_hold_expires_at>clock_timestamp()) RETURNING *,false AS expired",[r.id,next])).rows[0]!;
  if(!updated)throw conflict();await audit(c,updated,a);return {request:await view(c,updated),replayed:false};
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

 app.post<{Params:{requestId:string}}>(merchantPath+"/:requestId/complete-cash",{bodyLimit:2048},(req,reply)=>handle(req,reply,async(c,a)=>{
  if(process.env.TRADEOS_MARKETPLACE_CASH_COLLECTION_ENABLED!=="true")throw missing();
  const q=object(req.query,["businessId","branchId"]),b=id(q.businessId),br=id(q.branchId),actor=await merchant(c,a,b,br);
  const body=object(req.body,["expectedRevision","expectedTotalMinor","cashReceivedMinor","confirmCashReceived"]);
  const expected=integer(body.expectedRevision,1,2147483646),total=integer(body.expectedTotalMinor,1,Number.MAX_SAFE_INTEGER),received=integer(body.cashReceivedMinor,1,Number.MAX_SAFE_INTEGER);
  if(body.confirmCashReceived!==true||total!==received)throw fail("Confirm the exact amount of cash physically received.",400,"PICKUP_CASH_CONFIRMATION_REQUIRED");
  const r=await fetchOrder(c,id(req.params.requestId),"business_id=$2 AND branch_id=$3",[b,br],true);
  if(total!==Number(r.subtotal_minor))throw conflict();
  if(r.state==="COMPLETED"&&r.revision===expected+1){
   const prior=await c.query<{sale_id:string;amount_minor:string}>("SELECT sale_id,amount_minor FROM marketplace_pickup_completions WHERE request_id=$1 AND business_id=$2 AND branch_id=$3",[r.id,b,br]);
   if(!prior.rows[0]||Number(prior.rows[0].amount_minor)!==total)throw conflict();
   return {request:await view(c,r,true),saleId:prior.rows[0].sale_id,replayed:true};
  }
  if(r.state!=="ACKNOWLEDGED"||r.revision!==expected||r.expired||!r.stock_hold_expires_at)throw conflict();
  const s=await liveStore(c,r.storefront_id);if(s.currency_code.trim()!==r.currency_code.trim())throw conflict();
  const snapshot=await lines(c,r.id);
  const holds=await c.query<{item_id:string;stock_unit_code:string;quantity:string}>(`SELECT item_id,stock_unit_code,quantity::numeric(24,8)::text FROM marketplace_stock_holds WHERE request_id=$1 AND business_id=$2 AND branch_id=$3 ORDER BY item_id,stock_unit_code`,[r.id,b,br]);
  if(!holds.rows.length)throw conflict();
  // Hold every affected stock lock before changing state. The transaction
  // excludes only its own hold; a failed sale restores it automatically.
  const outputs=(await c.query<{output_item_id:string}>("SELECT output_item_id FROM marketplace_pickup_recipe_outputs WHERE request_id=$1 AND business_id=$2 AND branch_id=$3 ORDER BY output_item_id",[r.id,b,br])).rows.map(x=>x.output_item_id);
  await lockPickupCatalog(c,s,snapshot.map(l=>l.public_unit_id),[...holds.rows.map(h=>h.item_id),...outputs]);
  const saleLines:SaleMutationPayload["lines"]=[];
  for(const l of snapshot){
   await liveLine(c,s,{unitId:l.public_unit_id,quantity:l.quantity,expectedPriceMinor:Number(l.unit_price_minor)});
   const unit=(await c.query<{item_id:string;unit_code:string}>("SELECT item_id,unit_code FROM marketplace_storefront_units WHERE storefront_id=$1 AND business_id=$2 AND id=$3",[s.id,b,l.public_unit_id])).rows[0];
   if(!unit||!holds.rows.some(h=>h.item_id===unit.item_id)&&!outputs.includes(unit.item_id))throw conflict();
   saleLines.push({itemId:unit.item_id,saleUnitCode:unit.unit_code,quantity:l.quantity,expectedUnitPriceMinor:Number(l.unit_price_minor)});
  }
  const updated=(await c.query<OrderRow>(`UPDATE marketplace_pickup_requests SET state='COMPLETED',revision=revision+1,updated_at=clock_timestamp()
   WHERE id=$1 AND state='ACKNOWLEDGED' AND expires_at>clock_timestamp() AND stock_hold_expires_at>clock_timestamp() RETURNING *,false AS expired`,[r.id])).rows[0];
  if(!updated)throw conflict();
  const planned=await planPickupStock(c,s,snapshot.map(l=>({unitId:l.public_unit_id,quantity:l.quantity})),true);
  if(planned.recipeOutputs.join(",")!==outputs.join(",")||planned.holds.length!==holds.rows.length||planned.holds.some(p=>!holds.rows.some(h=>h.item_id===p.itemId&&h.stock_unit_code===p.unit&&h.quantity===stockDecimal(p.quantity))))throw conflict();
  const sale=await applySaleMutationInTransaction(c,{businessId:b,branchId:br,clientMutationId:"marketplace-pickup:"+randomUUID(),occurredAt:updated.updated_at.toISOString()},
   {currencyCode:r.currency_code.trim(),cashierStaffId:actor.staff_id,cashierMembershipId:actor.membership_id,lines:saleLines,payments:[{method:"CASH",amountMinor:total}]});
  if(sale.idempotentReplay||sale.status!=="COMPLETED"||sale.totalMinor!==total)throw conflict();
  await c.query("INSERT INTO marketplace_pickup_completions(request_id,business_id,branch_id,sale_id,amount_minor,actor_user_id,received_at) VALUES($1,$2,$3,$4,$5,$6,$7)",[r.id,b,br,sale.saleId,total,a.userId,updated.updated_at]);
  await audit(c,updated,a);
  return {request:await view(c,updated,true),saleId:sale.saleId,replayed:false};
 }));

 app.post<{Params:{requestId:string}}>(merchantPath+"/:requestId/reserve",{bodyLimit:1024},(req,reply)=>handle(req,reply,async(c,a)=>{
  if(process.env.TRADEOS_MARKETPLACE_STOCK_HOLDS_ENABLED!=="true")throw missing();
  const q=object(req.query,["businessId","branchId"]),b=id(q.businessId),br=id(q.branchId);await merchant(c,a,b,br);
  const expected=integer(object(req.body,["expectedRevision"]).expectedRevision,1,2147483646);
  const r=await fetchOrder(c,id(req.params.requestId),"business_id=$2 AND branch_id=$3",[b,br],true);
  if(r.stock_hold_expires_at&&r.revision===expected+1&&r.state==="ACKNOWLEDGED")return {request:await view(c,r),replayed:true};
  if(r.revision!==expected||r.expired||r.state!=="ACKNOWLEDGED"||r.stock_hold_expires_at)throw conflict();
  const s=await liveStore(c,r.storefront_id);if(s.currency_code.trim()!==r.currency_code.trim())throw conflict();
  const requested=await lines(c,r.id);
  // Lock all affected catalog rows in the same deterministic order as POS sales.
  const ids=await c.query<{item_id:string}>(`SELECT DISTINCT u.item_id FROM marketplace_storefront_units u
   WHERE u.storefront_id=$1 AND u.business_id=$2 AND u.id=ANY($3::uuid[]) ORDER BY u.item_id`,[s.id,b,requested.map(l=>l.public_unit_id)]);
  const itemIds=ids.rows.map(x=>x.item_id);
  if(!itemIds.length)throw conflict();
  await c.query("SELECT id FROM catalog_items WHERE business_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE",[b,itemIds]);
  const planned=new Map<string,{itemId:string;unit:string;quantity:bigint}>();
  for(const l of requested){
   await liveLine(c,s,{unitId:l.public_unit_id,quantity:l.quantity,expectedPriceMinor:Number(l.unit_price_minor)});
   const item=(await c.query<{item_id:string;unit_code:string;stock_unit_code:string|null;track_stock:boolean;kind:string;has_recipe:boolean}>(`SELECT i.id AS item_id,u.unit_code,i.stock_unit_code,i.track_stock,i.kind,
    EXISTS(SELECT 1 FROM consumption_definitions cd WHERE cd.business_id=i.business_id AND cd.output_item_id=i.id) AS has_recipe
    FROM marketplace_storefront_units u JOIN catalog_items i ON i.id=u.item_id AND i.business_id=u.business_id
    WHERE u.id=$1 AND u.storefront_id=$2 AND u.business_id=$3`,[l.public_unit_id,s.id,b])).rows[0];
   if(!item||!item.track_stock||!item.stock_unit_code||item.has_recipe||item.kind!=="PRODUCT")throw fail("Stock holds currently require tracked products without recipe consumption. Review other items manually.",409,"MARKETPLACE_STOCK_HOLD_UNSUPPORTED");
   const conversion=await c.query<{from_unit_code:string;to_unit_code:string;factor:string}>("SELECT from_unit_code,to_unit_code,factor FROM item_unit_conversions WHERE item_id=$1 ORDER BY from_unit_code,to_unit_code",[item.item_id]);
   let quantity:bigint;
   try{const converter=new UnitConverter(conversion.rows.map(x=>({from:x.from_unit_code,to:x.to_unit_code,factor:Number(x.factor)})));
    quantity=quantityUnits(converter.convert(l.quantity,item.unit_code,item.stock_unit_code));}
   catch{throw fail("Stock-unit conversion cannot be verified",409,"MARKETPLACE_STOCK_CONVERSION_INVALID");}
   if(quantity<=0n)throw fail("Stock-unit quantity cannot be verified",409,"MARKETPLACE_STOCK_CONVERSION_INVALID");
   const key=item.item_id+":"+item.stock_unit_code,previous=planned.get(key);
   planned.set(key,{itemId:item.item_id,unit:item.stock_unit_code,quantity:(previous?.quantity??0n)+quantity});
  }
  for(const item of [...planned.values()].sort((x,y)=>x.itemId.localeCompare(y.itemId))){
   const amount=(item.quantity/100000000n).toString()+"."+(item.quantity%100000000n).toString().padStart(8,"0");
   const available=await c.query<{sufficient:boolean}>(`SELECT COALESCE(sum(quantity_delta),0)-marketplace_active_stock_holds($1,$2,$3,$4)>=$5::numeric AS sufficient
    FROM inventory_movements WHERE business_id=$1 AND branch_id=$2 AND item_id=$3 AND stock_unit_code=$4 AND location_type='AVAILABLE'`,[b,br,item.itemId,item.unit,amount]);
   if(!available.rows[0]?.sufficient)throw fail("Insufficient unreserved stock",409,"MARKETPLACE_INSUFFICIENT_STOCK");
   await c.query("INSERT INTO marketplace_stock_holds(request_id,business_id,branch_id,item_id,stock_unit_code,quantity) VALUES($1,$2,$3,$4,$5,$6)",[r.id,b,br,item.itemId,item.unit,amount]);
  }
  const updated=(await c.query<OrderRow>(`UPDATE marketplace_pickup_requests SET stock_hold_expires_at=LEAST(expires_at,clock_timestamp()+interval '30 minutes'),revision=revision+1,updated_at=now()
   WHERE id=$1 AND expires_at>clock_timestamp() RETURNING *,false AS expired`,[r.id])).rows[0];
  if(!updated)throw conflict();
  await c.query("INSERT INTO marketplace_pickup_request_events(request_id,revision,actor_user_id,state,event_kind) VALUES($1,$2,$3,$4,'STOCK_RESERVED')",[r.id,updated.revision,a.userId,updated.state]);
  await recordMarketplaceEvent(c,updated,"MARKETPLACE_PICKUP_STOCK_RESERVED");
  return {request:await view(c,updated),replayed:false};
 }));
}
