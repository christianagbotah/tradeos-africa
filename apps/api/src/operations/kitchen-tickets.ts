import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply } from "fastify";
import { createKitchenTicket, applyKitchenCommand, KitchenTicketError, type KitchenTicket, type KitchenTicketLine, type KitchenCommand } from "@tradeos/domain";
import { requireBusinessRole, type BusinessAccess, type BusinessRole } from "../auth/authorization.js";
import { authenticateAccessToken, AuthError } from "../auth/security.js";
import { withTransaction, type DatabaseClient, type DatabasePool } from "../db.js";

const roles: readonly BusinessRole[] = ["OWNER", "ADMIN", "MANAGER"];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Scope = { businessId: string; branchId: string };
type Query = { businessId?: string; branchId?: string; includeClosed?: string };
type Actor = BusinessAccess & { staffId: string };
class KitchenRequestError extends Error {
  readonly code: string; readonly statusCode: number;
  constructor(code: string, statusCode: number, message: string) { super(message); this.code=code; this.statusCode=statusCode; }
}
function requiredId(value: unknown): string {
  if (typeof value !== "string" || !uuid.test(value)) throw new KitchenRequestError("INVALID_SCOPE",400,"Valid identifiers are required.");
  return value;
}
function scope(query: Query): Scope {
  return { businessId: requiredId(query.businessId), branchId: requiredId(query.branchId) };
}
function object(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) {
    throw new KitchenRequestError("INVALID_TICKET",400,"Unexpected or invalid ticket fields.");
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
  if (!branch.rowCount) throw new KitchenRequestError("BRANCH_NOT_FOUND",404,"Active branch not found.");
  const membership = await client.query(`SELECT m.id FROM business_memberships m JOIN staff st ON st.id=m.staff_id AND st.business_id=m.business_id
    JOIN businesses b ON b.id=m.business_id
    WHERE m.id=$1 AND m.business_id=$2 AND m.staff_id=$3 AND m.status='ACTIVE'
    AND m.role IN ('OWNER','ADMIN','MANAGER') AND st.is_active=true AND b.status='ACTIVE' FOR SHARE OF m,st,b`,
    [a.membershipId,s.businessId,a.staffId]);
  if (!membership.rowCount) throw new AuthError("Business access is unavailable.",403,"BUSINESS_ACCESS_DENIED");
}
async function audit(client: DatabaseClient, s: Scope, a: Actor, ticket: KitchenTicket, event: string, correlation: string) {
  await client.query(`INSERT INTO audit_events(business_id,branch_id,actor_staff_id,event_type,entity_type,entity_id,correlation_id,payload)
    VALUES($1,$2,$3,$4,'KITCHEN_TICKET',$5,$6,$7::jsonb)`,
    [s.businessId,s.branchId,a.staffId,event,ticket.id,correlation,JSON.stringify({revision:ticket.revision,state:ticket.state,station:ticket.events.at(-1)?.station??null})]);
}
function fail(error: unknown, reply: FastifyReply) {
  if (error instanceof KitchenRequestError || error instanceof AuthError) return reply.code(error.statusCode).send({error:error.code,message:error.message});
  if (error instanceof KitchenTicketError) return reply.code(error.code==="INVALID_TICKET"?400:409).send({error:error.code,message:error.message});
  throw error;
}
export function registerKitchenTicketRoutes(app: FastifyInstance,pool: DatabasePool) {
  app.get<{Querystring:Query}>("/v1/kitchen/tickets",async(request,reply)=>{
    try {
      const s=scope(request.query),a=await actor(pool,request.headers.authorization,s);
      if(request.query.includeClosed!==undefined && !["true","false"].includes(request.query.includeClosed)) throw new KitchenRequestError("INVALID_TICKET",400,"Invalid list filter.");
      const result=await withTransaction(pool,async client=>{
        await verifyScope(client,s,a,false);
        const rows=await client.query<{snapshot:KitchenTicket}>(`SELECT snapshot FROM kitchen_preparation_tickets
          WHERE business_id=$1 AND branch_id=$2 AND ($3::boolean OR state NOT IN ('CLOSED','CANCELLED'))
          ORDER BY created_at DESC,id DESC LIMIT 101`,[s.businessId,s.branchId,request.query.includeClosed==="true"]);
        return {tickets:rows.rows.slice(0,100).map(row=>row.snapshot),hasMore:rows.rows.length>100};
      });
      reply.header("Cache-Control","private, no-store");return result;
    } catch(error){return fail(error,reply);}
  });
  app.post<{Querystring:Query;Body:unknown}>("/v1/kitchen/tickets",async(request,reply)=>{
    try {
      const s=scope(request.query),a=await actor(pool,request.headers.authorization,s);
      const body=object(request.body,["orderReference","pickupNumber","lines"]);
      if (!Array.isArray(body.lines)) throw new KitchenRequestError("INVALID_TICKET",400,"Preparation lines are required.");
      const lines=body.lines.map(value=>object(value,["id","station","name","quantity","modifiers","allergyNote"])) as unknown as KitchenTicketLine[];
      const draft=createKitchenTicket({...s,id:randomUUID(),orderReference:body.orderReference as string,pickupNumber:body.pickupNumber as string,lines});
      const result=await withTransaction(pool,async client=>{
        await verifyScope(client,s,a,true);
        const existing=await client.query<{snapshot:KitchenTicket;matches:boolean}>(`SELECT snapshot,
          pickup_number=$4 AND snapshot->'lines'=$5::jsonb AS matches FROM kitchen_preparation_tickets
          WHERE business_id=$1 AND branch_id=$2 AND order_reference=$3`,
          [s.businessId,s.branchId,draft.orderReference,draft.pickupNumber,JSON.stringify(draft.lines)]);
        if(existing.rows[0]){
          if(!existing.rows[0].matches) throw new KitchenRequestError("ORDER_REFERENCE_CONFLICT",409,"Order reference already has different preparation details.");
          return {ticket:existing.rows[0].snapshot,replayed:true};
        }
        const conflict=await client.query("SELECT id FROM kitchen_preparation_tickets WHERE business_id=$1 AND branch_id=$2 AND pickup_number=$3 AND state NOT IN ('CLOSED','CANCELLED')",[s.businessId,s.branchId,draft.pickupNumber]);
        if(conflict.rowCount) throw new KitchenRequestError("PICKUP_NUMBER_IN_USE",409,"Pickup number is in use.");
        await client.query(`INSERT INTO kitchen_preparation_tickets(id,business_id,branch_id,order_reference,pickup_number,created_by_staff_id,state,revision,snapshot)
          VALUES($1,$2,$3,$4,$5,$6,'NEW',0,$7::jsonb)`,[draft.id,s.businessId,s.branchId,draft.orderReference,draft.pickupNumber,a.staffId,JSON.stringify(draft)]);
        await audit(client,s,a,draft,"KITCHEN_TICKET_CREATED",draft.orderReference);
        return {ticket:draft,replayed:false};
      });
      reply.header("Cache-Control","private, no-store");return reply.code(result.replayed?200:201).send(result);
    }catch(error){return fail(error,reply);}
  });
  app.patch<{Querystring:Query;Params:{ticketId:string};Body:unknown}>("/v1/kitchen/tickets/:ticketId",async(request,reply)=>{
    try {
      const s=scope(request.query),a=await actor(pool,request.headers.authorization,s),ticketId=requiredId(request.params.ticketId);
      const body=object(request.body,["commandId","expectedRevision","action","station","reason"]);
      const command:KitchenCommand={...s,actorStaffId:a.staffId,commandId:requiredId(body.commandId),expectedRevision:body.expectedRevision as number,
        action:body.action as KitchenCommand["action"],...(body.station!==undefined?{station:body.station as NonNullable<KitchenCommand["station"]>}:{}),
        ...(body.reason!==undefined?{reason:body.reason as string}:{})};
      const result=await withTransaction(pool,async client=>{
        await verifyScope(client,s,a,true);
        const row=(await client.query<{snapshot:KitchenTicket}>("SELECT snapshot FROM kitchen_preparation_tickets WHERE business_id=$1 AND branch_id=$2 AND id=$3 FOR UPDATE",[s.businessId,s.branchId,ticketId])).rows[0];
        if(!row) throw new KitchenRequestError("TICKET_NOT_FOUND",404,"Preparation ticket not found.");
        const next=applyKitchenCommand(row.snapshot,command);
        if(!next.replayed){
          await client.query("UPDATE kitchen_preparation_tickets SET snapshot=$4::jsonb,state=$5,revision=$6,updated_at=now() WHERE business_id=$1 AND branch_id=$2 AND id=$3",
            [s.businessId,s.branchId,ticketId,JSON.stringify(next.ticket),next.ticket.state,next.ticket.revision]);
          await audit(client,s,a,next.ticket,"KITCHEN_TICKET_TRANSITION",command.commandId);
        }
        return next;
      });
      reply.header("Cache-Control","private, no-store");return result;
    }catch(error){return fail(error,reply);}
  });
}
