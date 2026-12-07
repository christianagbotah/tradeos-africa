import {randomUUID} from "node:crypto";
import {planPartialPickup,reservationWeight} from "@tradeos/domain";
import {applySaleMutationInTransaction,SaleMutationError} from "../commerce/sales.js";
import {resolveCustomerPrice,PriceRuleError} from "../commerce/price-rules.js";
import {CustomerCreditError} from "../commerce/customer-credit.js";
import {CashbookError} from "../commerce/cashbook.js";
import {ShiftSalePolicyError} from "./shift-sale-policy.js";
import type { FastifyInstance, FastifyReply } from "fastify";
import { requireBusinessRole, type BusinessAccess, type BusinessRole } from "../auth/authorization.js";
import { authenticateAccessToken, AuthError } from "../auth/security.js";
import { withTransaction, type DatabaseClient, type DatabasePool } from "../db.js";

const roles: readonly BusinessRole[] = ["OWNER", "ADMIN"];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Scope = { businessId: string; branchId: string };
type Query = { businessId?: string; branchId?: string; from?: string; to?: string };
type Actor = BusinessAccess & { staffId: string };
class ReservationError extends Error {
  readonly code: string; readonly statusCode: number;
  constructor(code: string, statusCode: number, message: string) { super(message); this.code=code; this.statusCode=statusCode; }
}
function requiredId(value: unknown): string {
  if (typeof value !== "string" || !uuid.test(value)) throw new ReservationError("INVALID_SCOPE",400,"Valid identifiers are required.");
  return value.toLowerCase();
}
function scope(query: Query): Scope {
  return { businessId: requiredId(query.businessId), branchId: requiredId(query.branchId) };
}
function object(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) {
    throw new ReservationError("INVALID_RESERVATION",400,"Unexpected reservation fields.");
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
  if (!branch.rowCount) throw new ReservationError("BRANCH_NOT_FOUND",404,"Active branch not found.");
  const membership = await client.query(`SELECT m.id FROM business_memberships m JOIN staff st ON st.id=m.staff_id AND st.business_id=m.business_id
    JOIN businesses b ON b.id=m.business_id
    WHERE m.id=$1 AND m.business_id=$2 AND m.staff_id=$3 AND m.status='ACTIVE'
    AND m.role IN ('OWNER','ADMIN') AND st.is_active=true AND b.status='ACTIVE' FOR SHARE OF m,st,b`,
    [a.membershipId,s.businessId,a.staffId]);
  if (!membership.rowCount) throw new AuthError("Business access is unavailable.",403,"BUSINESS_ACCESS_DENIED");
}
type Reservation={id:string;business_id:string;branch_id:string;customer_id:string;item_id:string;stock_unit_code:string;quantity:string;remaining_quantity:string;picked_quantity:string;cancelled_quantity:string;quoted_unit_minor:string;currency_code:string;actor_staff_id:string;note:string;created_at:Date};
type Event={id:string;business_id:string;branch_id:string;reservation_id:string;command_id:string;actor_staff_id:string;kind:"PICKUP"|"CANCEL";quantity:string;expected_unit_minor:string|null;payment_method:"CASH"|"CUSTOMER_CREDIT"|null;note:string;occurred_at:Date};
function quantity(v:unknown){if(typeof v!=="number")throw new ReservationError("INVALID_RESERVATION",400,"Measured quantity required.");try{if(reservationWeight(v)<=0n)throw Error();}catch{throw new ReservationError("INVALID_RESERVATION",400,"Valid positive quantity with up to eight decimals required.");}return v;}
function price(v:unknown){if(typeof v!=="number"||!Number.isSafeInteger(v)||v<=0)throw new ReservationError("INVALID_RESERVATION",400,"Confirm a positive unit price.");return v;}
function note(v:unknown){if(typeof v!=="string"||!v.trim()||v.trim().length>250||/[\u0000-\u001f\u007f]/.test(v))throw new ReservationError("INVALID_RESERVATION",400,"A short reason is required.");return v.trim();}
function view(r:Reservation){return {reservationId:r.id,businessId:r.business_id,branchId:r.branch_id,customerId:r.customer_id,itemId:r.item_id,unitCode:r.stock_unit_code,quantity:Number(r.quantity),remaining:Number(r.remaining_quantity),picked:Number(r.picked_quantity),cancelled:Number(r.cancelled_quantity),quotedUnitMinor:Number(r.quoted_unit_minor),currencyCode:r.currency_code,actorStaffId:r.actor_staff_id,note:r.note,createdAt:r.created_at.toISOString()};}
async function eventView(c:DatabaseClient,e:Event){
 const sale=e.kind==="PICKUP"?(await c.query<{id:string;total_minor:string}>("SELECT id,total_minor FROM sales WHERE business_id=$1 AND branch_id=$2 AND client_mutation_id=$3",[e.business_id,e.branch_id,"customer-pickup:"+e.command_id])).rows[0]:undefined;
 if(e.kind==="PICKUP"&&!sale)throw new Error("Missing canonical pickup sale evidence.");
 return {eventId:e.id,businessId:e.business_id,branchId:e.branch_id,reservationId:e.reservation_id,commandId:e.command_id,actorStaffId:e.actor_staff_id,kind:e.kind,quantity:Number(e.quantity),expectedUnitMinor:e.expected_unit_minor===null?null:Number(e.expected_unit_minor),paymentMethod:e.payment_method,note:e.note,occurredAt:e.occurred_at.toISOString(),saleId:sale?.id??null,amountMinor:sale?Number(sale.total_minor):0};
}
async function find(c:DatabaseClient,s:Scope,id:string){const r=(await c.query<Reservation>("SELECT * FROM customer_stock_reservation_balances WHERE id=$1 AND business_id=$2 AND branch_id=$3",[id,s.businessId,s.branchId])).rows[0];if(!r)throw new ReservationError("RESERVATION_NOT_FOUND",404,"Reservation unavailable.");return r;}
async function audit(c:DatabaseClient,s:Scope,a:Actor,id:string,command:string,event:string,payload:object){await c.query(`INSERT INTO audit_events(business_id,branch_id,actor_staff_id,event_type,entity_type,entity_id,correlation_id,payload) VALUES($1,$2,$3,$4,'CUSTOMER_STOCK_RESERVATION',$5,$6,$7::jsonb)`,[s.businessId,s.branchId,a.staffId,event,id,command,JSON.stringify(payload)]);}
function fail(e:unknown,reply:FastifyReply){
 if(e instanceof ReservationError||e instanceof AuthError)return reply.code(e.statusCode).send({error:e.code,message:e.message});
 if(e instanceof SaleMutationError||e instanceof CustomerCreditError||e instanceof PriceRuleError||e instanceof CashbookError||e instanceof ShiftSalePolicyError)return reply.code(409).send({error:e.code,message:e.message});
 const pg=e as {code?:string}|null;if(pg?.code==="23505"||pg?.code==="23514")return reply.code(409).send({error:"RESERVATION_CONFLICT",message:"Stock, customer or pickup evidence changed; refresh and review."});throw e;
}
async function customer(c:DatabaseClient,s:Scope,id:string,active=true){const r=(await c.query<{currency_code:string}>("SELECT b.currency_code FROM customers cu JOIN businesses b ON b.id=cu.business_id WHERE cu.id=$1 AND cu.business_id=$2 AND ($3=false OR cu.is_active) FOR UPDATE OF cu",[id,s.businessId,active])).rows[0];if(!r)throw new ReservationError("CUSTOMER_UNAVAILABLE",404,"Customer unavailable.");return r.currency_code;}
async function product(c:DatabaseClient,s:Scope,itemId:string,customerId:string){
 const r=(await c.query<{name:string;stock_unit_code:string;default_sale_price_minor:string|null}>(`SELECT i.name,i.stock_unit_code,u.default_sale_price_minor FROM catalog_items i JOIN catalog_item_units u ON u.item_id=i.id AND u.business_id=i.business_id AND u.unit_code=i.stock_unit_code AND u.can_sell WHERE i.id=$1 AND i.business_id=$2 AND i.is_active AND i.kind='PRODUCT' AND i.track_stock FOR UPDATE OF i`,[itemId,s.businessId])).rows[0];
 if(!r||r.default_sale_price_minor===null)throw new ReservationError("ITEM_UNAVAILABLE",404,"Tracked product with a sellable base unit is required.");
 const effective=await resolveCustomerPrice(c,{businessId:s.businessId,customerId,itemId,unitCode:r.stock_unit_code,catalogMinor:price(Number(r.default_sale_price_minor))});
 return {...r,unitMinor:price(effective.unitPriceMinor)};
}
async function lock(c:DatabaseClient,s:Scope,id:string){await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",["customer-reservation:"+s.businessId+":"+id]);}
export function registerCustomerReservationRoutes(app:FastifyInstance,pool:DatabasePool){
 const endpoint="/v1/customers/stock-reservations";
 app.get<{Querystring:Query}>(endpoint,async(request,reply)=>{
  try{const s=scope(request.query),a=await actor(pool,request.headers.authorization,s);
   const result=await withTransaction(pool,async c=>{await verifyScope(c,s,a,false);
    const rows=await c.query<Reservation>("SELECT * FROM customer_stock_reservation_balances WHERE business_id=$1 AND branch_id=$2 ORDER BY (remaining_quantity>0) DESC,created_at DESC,id LIMIT 101",[s.businessId,s.branchId]);
    if(rows.rows.length>100&&Number(rows.rows[100]!.remaining_quantity)>0)throw new ReservationError("RESERVATION_LIMIT",409,"Too many active holds; contact support.");
    const events=await c.query<Event>("SELECT * FROM customer_stock_reservation_events WHERE business_id=$1 AND branch_id=$2 ORDER BY occurred_at DESC,id DESC LIMIT 101",[s.businessId,s.branchId]);
    const history=[];for(const e of events.rows.slice(0,100))history.push(await eventView(c,e));
    return {...s,reservations:rows.rows.slice(0,100).map(view),events:history,hasMore:rows.rows.length>100,hasOlderEvents:events.rows.length>100};
   });return reply.header("Cache-Control","private, no-store").send(result);
  }catch(e){return fail(e,reply);}
 });
 app.post<{Querystring:Query;Body:unknown}>(endpoint+"/quote",async(request,reply)=>{
  try{const s=scope(request.query),a=await actor(pool,request.headers.authorization,s),b=object(request.body,["customerId","itemId"]),customerId=requiredId(b.customerId),itemId=requiredId(b.itemId);
   const result=await withTransaction(pool,async c=>{await verifyScope(c,s,a,false);const currencyCode=await customer(c,s,customerId),p=await product(c,s,itemId,customerId);
    const available=Number((await c.query("SELECT COALESCE(sum(quantity_delta),0)-marketplace_active_stock_holds($1,$2,$3,$4) AS available FROM inventory_movements WHERE business_id=$1 AND branch_id=$2 AND item_id=$3 AND stock_unit_code=$4 AND location_type='AVAILABLE'",[s.businessId,s.branchId,itemId,p.stock_unit_code])).rows[0]?.available);
    return {...s,customerId,itemId,unitCode:p.stock_unit_code,unitMinor:p.unitMinor,currencyCode,available};
   });return reply.header("Cache-Control","private, no-store").send(result);
  }catch(e){return fail(e,reply);}
 });
 app.post<{Querystring:Query;Body:unknown}>(endpoint,async(request,reply)=>{
  try{const s=scope(request.query),a=await actor(pool,request.headers.authorization,s),b=object(request.body,["reservationId","customerId","itemId","quantity","expectedUnitMinor","note"]),id=requiredId(b.reservationId),customerId=requiredId(b.customerId),itemId=requiredId(b.itemId),qty=quantity(b.quantity),unit=price(b.expectedUnitMinor),reason=note(b.note);
   const result=await withTransaction(pool,async c=>{await verifyScope(c,s,a,true);await lock(c,s,id);
    const prior=(await c.query<Reservation>("SELECT * FROM customer_stock_reservation_balances WHERE id=$1 AND business_id=$2 AND branch_id=$3",[id,s.businessId,s.branchId])).rows[0];
    if(prior){if(prior.customer_id!==customerId||prior.item_id!==itemId||Number(prior.quantity)!==qty||Number(prior.quoted_unit_minor)!==unit||prior.actor_staff_id!==a.staffId||prior.note!==reason)throw new ReservationError("COMMAND_CONFLICT",409,"Reservation identity already used.");return {reservation:view(prior),replayed:true};}
    const currencyCode=await customer(c,s,customerId),p=await product(c,s,itemId,customerId);
    if(p.unitMinor!==unit)throw new ReservationError("PRICE_CHANGED",409,"Review the current customer price.");
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",["customer-reservation-limit:"+s.businessId+":"+s.branchId]);
    if(Number((await c.query("SELECT count(*) FROM customer_stock_reservation_balances WHERE business_id=$1 AND branch_id=$2 AND remaining_quantity>0",[s.businessId,s.branchId])).rows[0]?.count)>=100)throw new ReservationError("RESERVATION_LIMIT",409,"Close a completed reservation first.");
    await c.query("INSERT INTO customer_stock_reservations(id,business_id,branch_id,customer_id,item_id,stock_unit_code,quantity,quoted_unit_minor,currency_code,actor_staff_id,note,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,now())",[id,s.businessId,s.branchId,customerId,itemId,p.stock_unit_code,qty,unit,currencyCode,a.staffId,reason]);
    await audit(c,s,a,id,id,"CUSTOMER_STOCK_RESERVED",{itemId,customerId,quantity:qty,quotedUnitMinor:unit});return {reservation:view(await find(c,s,id)),replayed:false};
   });return reply.header("Cache-Control","private, no-store").code(result.replayed?200:201).send(result);
  }catch(e){return fail(e,reply);}
 });
 app.post<{Querystring:Query;Params:{reservationId:string};Body:unknown}>(endpoint+"/:reservationId/events",async(request,reply)=>{
  try{const s=scope(request.query),a=await actor(pool,request.headers.authorization,s),id=requiredId(request.params.reservationId),b=object(request.body,["commandId","kind","quantity","expectedUnitMinor","paymentMethod","note","physicalConfirmed"]),commandId=requiredId(b.commandId),qty=quantity(b.quantity),reason=note(b.note);
   if(b.kind!=="PICKUP"&&b.kind!=="CANCEL")throw new ReservationError("INVALID_RESERVATION",400,"Choose pickup or cancellation.");
   const kind=b.kind,unit=kind==="PICKUP"?price(b.expectedUnitMinor):null,method=kind==="PICKUP"?b.paymentMethod:null;
   if(kind==="PICKUP"?(b.physicalConfirmed!==true||(method!=="CASH"&&method!=="CUSTOMER_CREDIT")):(b.expectedUnitMinor!==null||b.paymentMethod!==null||b.physicalConfirmed!==undefined))throw new ReservationError("INVALID_RESERVATION",400,"Confirm physical pickup and cash received or approved customer credit.");
   const result=await withTransaction(pool,async c=>{await verifyScope(c,s,a,true);await lock(c,s,commandId);
    const prior=(await c.query<Event>("SELECT * FROM customer_stock_reservation_events WHERE business_id=$1 AND command_id=$2",[s.businessId,commandId])).rows[0];
    if(prior){if(prior.branch_id!==s.branchId||prior.reservation_id!==id||prior.actor_staff_id!==a.staffId||prior.kind!==kind||Number(prior.quantity)!==qty||(prior.expected_unit_minor===null?null:Number(prior.expected_unit_minor))!==unit||prior.payment_method!==method||prior.note!==reason)throw new ReservationError("COMMAND_CONFLICT",409,"Pickup command already used.");return {reservation:view(await find(c,s,id)),event:await eventView(c,prior),replayed:true};}
    // Customer before catalog, as in the canonical sale and return path.
    const initial=await find(c,s,id);await customer(c,s,initial.customer_id,kind==="PICKUP");
    await c.query("SELECT id FROM customer_stock_reservations WHERE id=$1 FOR UPDATE",[id]);
    const r=await find(c,s,id);
    if(kind==="CANCEL"){if(Number(r.remaining_quantity)!==qty)throw new ReservationError("RESERVATION_CONFLICT",409,"Cancel the exact remaining quantity.");}
    else{
     const p=await product(c,s,r.item_id,r.customer_id);if(p.stock_unit_code!==r.stock_unit_code||p.unitMinor!==unit)throw new ReservationError("PRICE_CHANGED",409,"Price or stock basis changed; obtain a new quote.");
     try{planPartialPickup(Number(r.remaining_quantity),qty,unit!);}catch{throw new ReservationError("RESERVATION_CONFLICT",409,"Pickup exceeds held stock or amount is invalid.");}
    }
    const at=new Date().toISOString(),eventId=randomUUID();
    const event=(await c.query<Event>("INSERT INTO customer_stock_reservation_events(id,business_id,branch_id,reservation_id,command_id,actor_staff_id,kind,quantity,expected_unit_minor,payment_method,note,occurred_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *",[eventId,s.businessId,s.branchId,id,commandId,a.staffId,kind,qty,unit,method,reason,at])).rows[0]!;
    if(kind==="PICKUP"){
     const plan=planPartialPickup(Number(r.remaining_quantity),qty,unit!);
     const sale=await applySaleMutationInTransaction(c,{...s,clientMutationId:"customer-pickup:"+commandId,occurredAt:at},{currencyCode:r.currency_code,customerId:r.customer_id,cashierStaffId:a.staffId,cashierMembershipId:a.membershipId,lines:[{itemId:r.item_id,saleUnitCode:r.stock_unit_code,quantity:qty,expectedUnitPriceMinor:unit!}],payments:[{method:method as "CASH"|"CUSTOMER_CREDIT",amountMinor:plan.amountMinor}]});
     if(sale.idempotentReplay||sale.status!=="COMPLETED"||sale.totalMinor!==plan.amountMinor)throw new ReservationError("RESERVATION_CONFLICT",409,"Canonical pickup sale did not match.");
    }
    await audit(c,s,a,id,commandId,"CUSTOMER_RESERVATION_"+kind,{quantity:qty,expectedUnitMinor:unit,paymentMethod:method});return {reservation:view(await find(c,s,id)),event:await eventView(c,event),replayed:false};
   });return reply.header("Cache-Control","private, no-store").code(result.replayed?200:201).send(result);
  }catch(e){return fail(e,reply);}
 });
}
