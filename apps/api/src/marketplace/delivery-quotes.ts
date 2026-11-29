import {createHash} from "node:crypto";
import type {FastifyInstance,FastifyRequest,FastifyReply} from "fastify";
import {authenticateAccessToken,AuthError,type AuthContext} from "../auth/security.js";
import {withTransaction,type DatabasePool,type DatabaseClient} from "../db.js";
import {marketplaceEnabled} from "./storefronts.js";
import {MarketplaceStockConflict,planPickupStock,stockDecimal} from "./stock-availability.js";
const buyer="/v1/marketplace/delivery-quotes",merchant="/v1/marketplace/merchant/delivery-quotes";
const fail=(message:string,status=400,code="DELIVERY_QUOTE_INVALID")=>new AuthError(message,status,code);
const missing=()=>fail("Delivery quote unavailable",404,"DELIVERY_QUOTE_NOT_FOUND");
const conflict=()=>fail("Quote or listing changed. Refresh and review.",409,"DELIVERY_QUOTE_CONFLICT");
const forbidden=()=>fail("Delivery quote access unavailable",403,"DELIVERY_QUOTE_FORBIDDEN");
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function id(v:unknown){if(typeof v!=="string"||!uuid.test(v))throw fail("Valid identifier required");return v.toLowerCase();}
function object(v:unknown,keys:string[]):Record<string,unknown>{if(!v||typeof v!=="object"||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))throw fail("Invalid fields");return v as Record<string,unknown>;}
function integer(v:unknown,min:number,max:number){if(typeof v!=="number"||!Number.isSafeInteger(v)||v<min||v>max)throw fail("Invalid amount, quantity or revision");return v;}
function enabled(){return marketplaceEnabled()&&process.env.TRADEOS_MARKETPLACE_DELIVERY_QUOTES_ENABLED==="true";}
type Store={id:string;business_id:string;branch_id:string;display_name:string;currency_code:string};
type Selection={unitId:string;quantity:number;expectedPriceMinor:number};
type Line={public_unit_id:string;item_name:string;unit_label:string;quantity:number;unit_price_minor:string;line_total_minor:string};
type Row={id:string;business_id:string;branch_id:string;storefront_id:string;buyer_user_id:string;request_hash:string;storefront_name:string;destination_locality:string;currency_code:string;listed_subtotal_minor:string;delivery_minor:string|null;revision:number;state:string;created_at:Date;expires_at:Date;updated_at:Date;expired:boolean};
const columns="q.*,q.expires_at<=clock_timestamp() AS expired";
async function store(c:DatabaseClient,sid:string){
 const r=(await c.query<Store>(`SELECT s.id,s.business_id,s.branch_id,s.display_name,s.currency_code FROM marketplace_storefronts s JOIN businesses b ON b.id=s.business_id AND b.status='ACTIVE' AND b.currency_code=s.currency_code JOIN branches br ON br.id=s.branch_id AND br.business_id=s.business_id AND br.is_active WHERE s.id=$1 AND s.state='PUBLISHED' AND s.delivery FOR SHARE OF s,b,br`,[sid])).rows[0];
 if(!r)throw conflict();return r;
}
async function owner(c:DatabaseClient,a:AuthContext,q:unknown){
 const x=object(q,["businessId","branchId"]),b=id(x.businessId),br=id(x.branchId);
 const r=await c.query(`SELECT 1 FROM businesses b JOIN branches br ON br.business_id=b.id AND br.id=$2 AND br.is_active JOIN business_memberships m ON m.business_id=b.id AND m.user_id=$3 AND m.role='OWNER' AND m.status='ACTIVE' JOIN staff st ON st.id=m.staff_id AND st.business_id=b.id AND st.is_active AND st.role='OWNER' WHERE b.id=$1 AND b.status='ACTIVE' FOR SHARE OF b,br,m,st`,[b,br,a.userId]);
 if(r.rowCount!==1)throw forbidden();return {b,br};
}
async function liveLine(c:DatabaseClient,s:Store,x:Selection):Promise<Line>{
 const r=(await c.query<{id:string;item_name:string;unit_label:string;price_minor:string}>(`SELECT u.id,u.item_name,u.unit_label,u.price_minor::text FROM marketplace_storefront_units u JOIN catalog_items i ON i.id=u.item_id AND i.business_id=u.business_id AND i.is_active AND i.name=u.item_name AND i.kind=u.item_kind JOIN catalog_item_units cu ON cu.item_id=i.id AND cu.business_id=i.business_id AND cu.unit_code=u.unit_code AND cu.can_sell AND cu.unit_label=u.unit_label AND cu.default_sale_price_minor=u.price_minor WHERE u.storefront_id=$1 AND u.business_id=$2 AND u.id=$3 AND u.item_kind IN ('PRODUCT','PREPARED_PRODUCT') FOR SHARE OF u,i,cu`,[s.id,s.business_id,x.unitId])).rows[0];
 if(!r||Number(r.price_minor)!==x.expectedPriceMinor)throw conflict();
 const total=BigInt(r.price_minor)*BigInt(x.quantity);if(total>BigInt(Number.MAX_SAFE_INTEGER))throw fail("Amount too large");
 return {public_unit_id:r.id,item_name:r.item_name,unit_label:r.unit_label,quantity:x.quantity,unit_price_minor:r.price_minor,line_total_minor:total.toString()};
}
async function lines(c:DatabaseClient,id:string){return (await c.query<Line>("SELECT * FROM marketplace_delivery_quote_lines WHERE request_id=$1 ORDER BY public_unit_id",[id])).rows;}
async function view(c:DatabaseClient,r:Row){
 const active=!r.expired&&r.state==="QUOTED",fee=active?Number(r.delivery_minor):null;
 return {id:r.id,storefrontId:r.storefront_id,storefrontName:r.storefront_name,destinationLocality:r.destination_locality,currencyCode:r.currency_code.trim(),listedSubtotalMinor:Number(r.listed_subtotal_minor),deliveryMinor:fee,estimatedSubtotalWithDeliveryMinor:fee===null?null:Number(r.listed_subtotal_minor)+fee,
 revision:r.revision,state:r.expired&&["REQUESTED","QUOTED"].includes(r.state)?"EXPIRED":r.state,createdAt:r.created_at.toISOString(),expiresAt:r.expires_at.toISOString(),updatedAt:r.updated_at.toISOString(),
 lines:(await lines(c,r.id)).map(l=>({unitId:l.public_unit_id,name:l.item_name,unitLabel:l.unit_label,quantity:l.quantity,unitPriceMinor:Number(l.unit_price_minor),lineTotalMinor:Number(l.line_total_minor)})),
 fulfillment:"DELIVERY_QUOTE",binding:false,stockReserved:false,paymentEnabled:false,dispatchEnabled:false};
}
async function audit(c:DatabaseClient,r:Row,a:AuthContext){await c.query("INSERT INTO marketplace_delivery_quote_events(request_id,revision,actor_user_id,state,delivery_minor) VALUES($1,$2,$3,$4,$5)",[r.id,r.revision,a.userId,r.state,r.delivery_minor]);}
async function fetchRow(c:DatabaseClient,oid:string,filter:string,params:string[],lock=false){const r=(await c.query<Row>("SELECT "+columns+" FROM marketplace_delivery_quote_requests q WHERE q.id=$1 AND "+filter+(lock?" FOR UPDATE OF q":""),[oid,...params])).rows[0];if(!r)throw missing();return r;}
async function transition(c:DatabaseClient,r:Row,a:AuthContext,expected:number,next:string,fee:number|null){
 if(r.expired)throw conflict();
 if((await c.query("SELECT 1 FROM marketplace_delivery_order_requests WHERE quote_id=$1",[r.id])).rowCount)throw conflict();
 if(r.revision===expected+1&&r.state===next&&(r.delivery_minor===null?null:Number(r.delivery_minor))===fee)return {quote:await view(c,r),replayed:true};
 if(r.revision!==expected||!(r.state==="REQUESTED"||r.state==="QUOTED"&&next==="CANCELLED"))throw conflict();
 if(next==="QUOTED"){
  const s=await store(c,r.storefront_id);if(s.currency_code.trim()!==r.currency_code.trim())throw conflict();
  const selection=(await lines(c,r.id)).map(l=>({unitId:l.public_unit_id,quantity:l.quantity,expectedPriceMinor:Number(l.unit_price_minor)}));
  await planPickupStock(c,s,selection);
  for(const l of selection)await liveLine(c,s,l);
  if(BigInt(r.listed_subtotal_minor)+BigInt(fee!)>BigInt(Number.MAX_SAFE_INTEGER))throw fail("Amount too large");
 }
 const updated=(await c.query<Row>("UPDATE marketplace_delivery_quote_requests SET state=$2,delivery_minor=$3,revision=revision+1,updated_at=clock_timestamp() WHERE id=$1 AND expires_at>clock_timestamp() RETURNING *,false AS expired",[r.id,next,fee])).rows[0];if(!updated)throw conflict();
 await audit(c,updated,a);return {quote:await view(c,updated),replayed:false};
}

const orderBuyer="/v1/marketplace/delivery-order-requests",orderMerchant="/v1/marketplace/merchant/delivery-order-requests";
const ordersEnabled=()=>enabled()&&process.env.TRADEOS_MARKETPLACE_DELIVERY_ORDER_REQUESTS_ENABLED==="true";
type OrderRow={id:string;business_id:string;branch_id:string;quote_id:string;buyer_user_id:string;client_request_id:string;quote_revision:number;currency_code:string;listed_subtotal_minor:string;delivery_minor:string;revision:number;state:string;created_at:Date;expires_at:Date;updated_at:Date;expired:boolean};
const orderColumns="o.*,o.expires_at<=clock_timestamp() AS expired";
async function orderView(c:DatabaseClient,r:OrderRow){
 const q=(await c.query<Row>("SELECT "+columns+" FROM marketplace_delivery_quote_requests q WHERE id=$1 AND business_id=$2 AND branch_id=$3 AND buyer_user_id=$4",[r.quote_id,r.business_id,r.branch_id,r.buyer_user_id])).rows[0]!;
 const held=r.state==="REQUESTED"&&!r.expired&&(await c.query("SELECT 1 FROM marketplace_delivery_order_holds h JOIN marketplace_delivery_order_requests o ON o.id=h.order_id WHERE o.id=$1 AND o.state='REQUESTED' AND o.expires_at>clock_timestamp() LIMIT 1",[r.id])).rowCount===1;
 return {id:r.id,quoteId:r.quote_id,quoteRevision:r.quote_revision,storefrontId:q.storefront_id,storefrontName:q.storefront_name,destinationLocality:q.destination_locality,currencyCode:r.currency_code.trim(),listedSubtotalMinor:Number(r.listed_subtotal_minor),deliveryMinor:Number(r.delivery_minor),acceptedEstimateMinor:Number(r.listed_subtotal_minor)+Number(r.delivery_minor),revision:r.revision,state:r.expired&&r.state==="REQUESTED"?"EXPIRED":r.state,createdAt:r.created_at.toISOString(),expiresAt:r.expires_at.toISOString(),updatedAt:r.updated_at.toISOString(),
 lines:(await lines(c,r.quote_id)).map(l=>({unitId:l.public_unit_id,name:l.item_name,unitLabel:l.unit_label,quantity:l.quantity,unitPriceMinor:Number(l.unit_price_minor),lineTotalMinor:Number(l.line_total_minor)})),fulfillment:"DELIVERY_ORDER_REQUEST",stockReserved:held,finalTotalConfirmed:false,merchantConfirmed:false,dispatchEnabled:false,paymentEnabled:false};
}
async function orderAudit(c:DatabaseClient,r:OrderRow,a:AuthContext){await c.query("INSERT INTO marketplace_delivery_order_events(order_id,revision,actor_user_id,state) VALUES($1,$2,$3,$4)",[r.id,r.revision,a.userId,r.state]);}
async function orderFetch(c:DatabaseClient,oid:string,filter:string,params:string[],lock=false){const r=(await c.query<OrderRow>("SELECT "+orderColumns+" FROM marketplace_delivery_order_requests o WHERE o.id=$1 AND "+filter+(lock?" FOR UPDATE OF o":""),[oid,...params])).rows[0];if(!r)throw missing();return r;}
async function orderTransition(c:DatabaseClient,r:OrderRow,a:AuthContext,expected:number,state:"CANCELLED"|"DECLINED"){
 if(r.state===state&&r.revision===expected+1)return {order:await orderView(c,r),replayed:true};
 if(r.state!=="REQUESTED"||r.expired||r.revision!==expected)throw conflict();
 const next=(await c.query<OrderRow>("UPDATE marketplace_delivery_order_requests SET state=$2,revision=revision+1,updated_at=clock_timestamp() WHERE id=$1 AND expires_at>clock_timestamp() RETURNING *,false AS expired",[r.id,state])).rows[0];if(!next)throw conflict();
 await orderAudit(c,next,a);return {order:await orderView(c,next),replayed:false};
}

export function registerDeliveryQuoteRoutes(app:FastifyInstance,pool:DatabasePool){
 app.get("/v1/marketplace/delivery-order-capabilities",(_req,reply)=>{reply.header("Cache-Control","no-store");return {deliveryOrderRequestsEnabled:ordersEnabled(),finalTotalConfirmed:false,dispatchEnabled:false,paymentEnabled:false};});
 app.get("/v1/marketplace/delivery-quote-capabilities",(_req,reply)=>{reply.header("Cache-Control","no-store");return {deliveryQuotesEnabled:enabled(),orderingEnabled:false,dispatchEnabled:false,paymentEnabled:false};});
 async function handle(req:FastifyRequest,reply:FastifyReply,fn:(c:DatabaseClient,a:AuthContext)=>Promise<unknown>){
  reply.header("Cache-Control","private, no-store");
  try{if(!enabled())throw missing();const a=await authenticateAccessToken(pool,req.headers.authorization);return reply.send(await withTransaction(pool,async c=>{
   const live=await c.query("SELECT 1 FROM auth_sessions s JOIN app_users u ON u.id=s.user_id WHERE s.id=$1 AND u.id=$2 AND s.revoked_at IS NULL AND s.access_expires_at>now() AND u.status='ACTIVE' FOR SHARE OF s,u",[a.sessionId,a.userId]);if(live.rowCount!==1)throw fail("Authentication required",401,"DELIVERY_QUOTE_SESSION_INVALID");
   return fn(c,a);
  }));}catch(e){if(e instanceof MarketplaceStockConflict)return reply.code(409).send({error:"MARKETPLACE_STOCK_CHANGED",message:e.message,stockChanges:e.stockChanges});if(e instanceof AuthError)return reply.code(e.statusCode).send({error:e.code,message:e.message});req.log.error("Delivery quote operation failed");return reply.code(500).send({error:"DELIVERY_QUOTE_FAILED",message:"Delivery quote operation failed"});}
 }
 app.post(buyer,{bodyLimit:12000},(req,reply)=>handle(req,reply,async(c,a)=>{
  const b=object(req.body,["storefrontId","clientRequestId","currencyCode","destinationLocality","shareLocalityConsent","lines"]),sid=id(b.storefrontId),key=id(b.clientRequestId);
  if(typeof b.currencyCode!=="string"||! /^[A-Z]{3}$/.test(b.currencyCode)||b.shareLocalityConsent!==true||typeof b.destinationLocality!=="string")throw fail("Currency and explicit locality sharing consent required");
  const locality=b.destinationLocality.trim().replace(/ +/g," ");
  if(!/^[\p{L}][\p{L}\p{M} .'-]{1,79}$/u.test(locality))throw fail("Provide community or district only, not an address or phone number");
  if(!Array.isArray(b.lines)||b.lines.length<1||b.lines.length>20)throw fail("Choose 1 to 20 products");
  const selection=b.lines.map(v=>{const x=object(v,["unitId","quantity","expectedPriceMinor"]);return {unitId:id(x.unitId),quantity:integer(x.quantity,1,99),expectedPriceMinor:integer(x.expectedPriceMinor,0,Number.MAX_SAFE_INTEGER)};}).sort((x,y)=>x.unitId.localeCompare(y.unitId));
  if(new Set(selection.map(x=>x.unitId)).size!==selection.length||selection.reduce((n,x)=>n+x.quantity,0)>200)throw fail("Duplicate units or excessive quantity");
  const hash=createHash("sha256").update(JSON.stringify({sid,currencyCode:b.currencyCode,locality,selection})).digest("hex");
  await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",["marketplace-delivery-quote:"+a.userId]);
  const existing=(await c.query<Row>("SELECT "+columns+" FROM marketplace_delivery_quote_requests q WHERE buyer_user_id=$1 AND client_request_id=$2",[a.userId,key])).rows[0];
  if(existing){if(existing.request_hash.trim()!==hash)throw conflict();return {quote:await view(c,existing),replayed:true};}
  const quota=(await c.query<{n:number}>("SELECT count(*)::int AS n FROM marketplace_delivery_quote_requests WHERE buyer_user_id=$1 AND created_at>now()-interval '24 hours'",[a.userId])).rows[0]!.n;if(quota>=20)throw fail("Daily quote limit reached",429,"DELIVERY_QUOTE_LIMIT");
  const s=await store(c,sid);if(s.currency_code.trim()!==b.currencyCode)throw conflict();
  if((await c.query("SELECT 1 FROM business_memberships WHERE business_id=$1 AND user_id=$2 AND status='ACTIVE'",[s.business_id,a.userId])).rowCount)throw forbidden();
  await planPickupStock(c,s,selection);
  const snapshot:Line[]=[];for(const l of selection)snapshot.push(await liveLine(c,s,l));
  const total=snapshot.reduce((n,x)=>n+BigInt(x.line_total_minor),0n);if(total>BigInt(Number.MAX_SAFE_INTEGER))throw fail("Amount too large");
  const r=(await c.query<Row>(`INSERT INTO marketplace_delivery_quote_requests(business_id,branch_id,storefront_id,buyer_user_id,client_request_id,request_hash,storefront_name,destination_locality,currency_code,listed_subtotal_minor) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *,false AS expired`,[s.business_id,s.branch_id,s.id,a.userId,key,hash,s.display_name,locality,b.currencyCode,total.toString()])).rows[0]!;
  for(const l of snapshot)await c.query("INSERT INTO marketplace_delivery_quote_lines(request_id,public_unit_id,item_name,unit_label,quantity,unit_price_minor,line_total_minor) VALUES($1,$2,$3,$4,$5,$6,$7)",[r.id,l.public_unit_id,l.item_name,l.unit_label,l.quantity,l.unit_price_minor,l.line_total_minor]);
  await audit(c,r,a);return {quote:await view(c,r),replayed:false};
 }));
 app.get(buyer,(req,reply)=>handle(req,reply,async(c,a)=>{object(req.query,[]);const r=await c.query<Row>("SELECT "+columns+" FROM marketplace_delivery_quote_requests q WHERE buyer_user_id=$1 ORDER BY created_at DESC,id DESC LIMIT 50",[a.userId]);return {quotes:await Promise.all(r.rows.map(x=>view(c,x)))};}));
 app.get<{Params:{clientRequestId:string}}>(buyer+"/by-client-request/:clientRequestId",(req,reply)=>handle(req,reply,async(c,a)=>{object(req.query,[]);const key=id(req.params.clientRequestId);const row=(await c.query<Row>("SELECT "+columns+" FROM marketplace_delivery_quote_requests q WHERE buyer_user_id=$1 AND client_request_id=$2",[a.userId,key])).rows[0];return {quote:row?await view(c,row):null,clientRequestId:key};}));
 app.get<{Params:{requestId:string}}>(buyer+"/:requestId",(req,reply)=>handle(req,reply,async(c,a)=>{object(req.query,[]);return {quote:await view(c,await fetchRow(c,id(req.params.requestId),"buyer_user_id=$2",[a.userId]))};}));
 app.get(merchant,(req,reply)=>handle(req,reply,async(c,a)=>{const {b,br}=await owner(c,a,req.query);const r=await c.query<Row>("SELECT "+columns+" FROM marketplace_delivery_quote_requests q WHERE business_id=$1 AND branch_id=$2 ORDER BY created_at DESC,id DESC LIMIT 50",[b,br]);return {quotes:await Promise.all(r.rows.map(x=>view(c,x)))};}));
 app.post<{Params:{requestId:string}}>(buyer+"/:requestId/cancel",{bodyLimit:1024},(req,reply)=>handle(req,reply,async(c,a)=>{object(req.query,[]);const x=object(req.body,["expectedRevision"]);return transition(c,await fetchRow(c,id(req.params.requestId),"buyer_user_id=$2",[a.userId],true),a,integer(x.expectedRevision,1,2147483646),"CANCELLED",null);}));
 app.post<{Params:{requestId:string}}>(merchant+"/:requestId/decision",{bodyLimit:1024},(req,reply)=>handle(req,reply,async(c,a)=>{const {b,br}=await owner(c,a,req.query),x=object(req.body,["expectedRevision","decision","deliveryMinor"]);if(x.decision!=="QUOTED"&&x.decision!=="DECLINED")throw fail("Valid decision required");if(x.decision==="DECLINED"&&x.deliveryMinor!==undefined)throw fail("Declined quote cannot include delivery fee");const fee=x.decision==="QUOTED"?integer(x.deliveryMinor,0,Number.MAX_SAFE_INTEGER):null;return transition(c,await fetchRow(c,id(req.params.requestId),"business_id=$2 AND branch_id=$3",[b,br],true),a,integer(x.expectedRevision,1,2147483646),x.decision,fee);}));

 // The customer explicitly accepts the non-binding estimate, not a final
 // tax-inclusive payable amount. Final merchant review/dispatch are separate.
 const orderHandle=(req:FastifyRequest,reply:FastifyReply,fn:(c:DatabaseClient,a:AuthContext)=>Promise<unknown>)=>handle(req,reply,async(c,a)=>{if(!ordersEnabled())throw missing();return fn(c,a);});
 app.post(orderBuyer,{bodyLimit:2048},(req,reply)=>orderHandle(req,reply,async(c,a)=>{
  object(req.query,[]);
  const x=object(req.body,["quoteId","expectedQuoteRevision","clientRequestId","currencyCode","expectedEstimateMinor","confirmEstimateAndTemporaryHold"]),qid=id(x.quoteId),key=id(x.clientRequestId),rev=integer(x.expectedQuoteRevision,1,2147483646),estimate=integer(x.expectedEstimateMinor,0,Number.MAX_SAFE_INTEGER);
  if(x.confirmEstimateAndTemporaryHold!==true||typeof x.currencyCode!=="string"||! /^[A-Z]{3}$/.test(x.currencyCode))throw fail("Explicit estimate and temporary stock hold consent required");
  await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",["marketplace-delivery-order:"+a.userId]);
  const existing=(await c.query<OrderRow>("SELECT "+orderColumns+" FROM marketplace_delivery_order_requests o WHERE buyer_user_id=$1 AND client_request_id=$2",[a.userId,key])).rows[0];
  if(existing){if(existing.quote_id!==qid||existing.quote_revision!==rev||existing.currency_code.trim()!==x.currencyCode||Number(existing.listed_subtotal_minor)+Number(existing.delivery_minor)!==estimate)throw conflict();return {order:await orderView(c,existing),replayed:true};}
  const q=await fetchRow(c,qid,"buyer_user_id=$2",[a.userId],true);
  if(q.state!=="QUOTED"||q.expired||q.revision!==rev||q.currency_code.trim()!==x.currencyCode||q.delivery_minor===null||Number(q.listed_subtotal_minor)+Number(q.delivery_minor)!==estimate)throw conflict();
  if((await c.query("SELECT 1 FROM marketplace_delivery_order_requests WHERE quote_id=$1",[qid])).rowCount)throw conflict();
  const s=await store(c,q.storefront_id);
  if(s.business_id!==q.business_id||s.branch_id!==q.branch_id||s.currency_code.trim()!==x.currencyCode)throw conflict();
  if((await c.query("SELECT 1 FROM business_memberships WHERE business_id=$1 AND user_id=$2 AND status='ACTIVE'",[s.business_id,a.userId])).rowCount)throw forbidden();
  const snapshot=await lines(c,q.id),selection=snapshot.map(l=>({unitId:l.public_unit_id,quantity:l.quantity,expectedPriceMinor:Number(l.unit_price_minor)}));
  const plan=await planPickupStock(c,s,selection);
  if(!plan.holds.length||!selection.length)throw conflict();
  for(const l of snapshot){const current=await liveLine(c,s,{unitId:l.public_unit_id,quantity:l.quantity,expectedPriceMinor:Number(l.unit_price_minor)});if(current.item_name!==l.item_name||current.unit_label!==l.unit_label||current.line_total_minor!==l.line_total_minor)throw conflict();}
  if(snapshot.reduce((n,l)=>n+BigInt(l.line_total_minor),0n)!==BigInt(q.listed_subtotal_minor))throw conflict();
  const r=(await c.query<OrderRow>(`INSERT INTO marketplace_delivery_order_requests(business_id,branch_id,quote_id,buyer_user_id,quote_revision,client_request_id,currency_code,listed_subtotal_minor,delivery_minor,created_at,expires_at)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,statement_timestamp(),LEAST($10::timestamptz,statement_timestamp()+interval '30 minutes')) RETURNING *,false AS expired`,[s.business_id,s.branch_id,q.id,a.userId,rev,key,x.currencyCode,q.listed_subtotal_minor,q.delivery_minor,q.expires_at])).rows[0]!;
  for(const h of plan.holds)await c.query("INSERT INTO marketplace_delivery_order_holds(order_id,business_id,branch_id,item_id,stock_unit_code,quantity) VALUES($1,$2,$3,$4,$5,$6)",[r.id,s.business_id,s.branch_id,h.itemId,h.unit,stockDecimal(h.quantity)]);
  for(const output of plan.recipeOutputs)await c.query("INSERT INTO marketplace_delivery_order_recipe_outputs(order_id,business_id,branch_id,output_item_id) VALUES($1,$2,$3,$4)",[r.id,s.business_id,s.branch_id,output]);
  await orderAudit(c,r,a);const result=await orderView(c,r);if(!result.stockReserved)throw conflict();return {order:result,replayed:false};
 }));
 app.get(orderBuyer,(req,reply)=>orderHandle(req,reply,async(c,a)=>{object(req.query,[]);const rows=(await c.query<OrderRow>("SELECT "+orderColumns+" FROM marketplace_delivery_order_requests o WHERE buyer_user_id=$1 ORDER BY created_at DESC,id DESC LIMIT 50",[a.userId])).rows;return {orders:await Promise.all(rows.map(r=>orderView(c,r)))};}));
 app.get<{Params:{clientRequestId:string}}>(orderBuyer+"/by-client-request/:clientRequestId",(req,reply)=>orderHandle(req,reply,async(c,a)=>{object(req.query,[]);const key=id(req.params.clientRequestId);const r=(await c.query<OrderRow>("SELECT "+orderColumns+" FROM marketplace_delivery_order_requests o WHERE buyer_user_id=$1 AND client_request_id=$2",[a.userId,key])).rows[0];return {order:r?await orderView(c,r):null,clientRequestId:key};}));
 app.get(orderMerchant,(req,reply)=>orderHandle(req,reply,async(c,a)=>{const {b,br}=await owner(c,a,req.query);const rows=(await c.query<OrderRow>("SELECT "+orderColumns+" FROM marketplace_delivery_order_requests o WHERE business_id=$1 AND branch_id=$2 ORDER BY created_at DESC,id DESC LIMIT 50",[b,br])).rows;return {orders:await Promise.all(rows.map(r=>orderView(c,r)))};}));
 app.post<{Params:{orderId:string}}>(orderBuyer+"/:orderId/cancel",{bodyLimit:1024},(req,reply)=>orderHandle(req,reply,async(c,a)=>{object(req.query,[]);const x=object(req.body,["expectedRevision"]);return orderTransition(c,await orderFetch(c,id(req.params.orderId),"buyer_user_id=$2",[a.userId],true),a,integer(x.expectedRevision,1,2147483646),"CANCELLED");}));
 app.post<{Params:{orderId:string}}>(orderMerchant+"/:orderId/decline",{bodyLimit:1024},(req,reply)=>orderHandle(req,reply,async(c,a)=>{const {b,br}=await owner(c,a,req.query),x=object(req.body,["expectedRevision"]);return orderTransition(c,await orderFetch(c,id(req.params.orderId),"business_id=$2 AND branch_id=$3",[b,br],true),a,integer(x.expectedRevision,1,2147483646),"DECLINED");}));
}
