import type { FastifyInstance, FastifyReply } from "fastify";
import { randomUUID } from "node:crypto";
import { planMeasuredRecovery, recoveryUnits } from "@tradeos/domain";
import { adjustValuation, valuationSnapshotForUpdate } from "../commerce/valuation.js";
import { requireBusinessRole, type BusinessAccess, type BusinessRole } from "../auth/authorization.js";
import { authenticateAccessToken, AuthError } from "../auth/security.js";
import { withTransaction, type DatabaseClient, type DatabasePool } from "../db.js";

const roles: readonly BusinessRole[] = ["OWNER", "ADMIN"];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Scope = { businessId: string; branchId: string };
type Query = { businessId?: string; branchId?: string; from?: string; to?: string };
type Actor = BusinessAccess & { staffId: string };
class RecoveryError extends Error {
  readonly code: string; readonly statusCode: number;
  constructor(code: string, statusCode: number, message: string) { super(message); this.code=code; this.statusCode=statusCode; }
}
function requiredId(value: unknown): string {
  if (typeof value !== "string" || !uuid.test(value)) throw new RecoveryError("INVALID_SCOPE",400,"Valid identifiers are required.");
  return value.toLowerCase();
}
function scope(query: Query): Scope {
  return { businessId: requiredId(query.businessId), branchId: requiredId(query.branchId) };
}
function object(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) {
    throw new RecoveryError("INVALID_RECOVERY",400,"Unexpected or invalid recovery fields.");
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
  if (!branch.rowCount) throw new RecoveryError("BRANCH_NOT_FOUND",404,"Active branch not found.");
  const membership = await client.query(`SELECT m.id FROM business_memberships m JOIN staff st ON st.id=m.staff_id AND st.business_id=m.business_id
    JOIN businesses b ON b.id=m.business_id
    WHERE m.id=$1 AND m.business_id=$2 AND m.staff_id=$3 AND m.status='ACTIVE'
    AND m.role IN ('OWNER','ADMIN') AND st.is_active=true AND b.status='ACTIVE' FOR SHARE OF m,st,b`,
    [a.membershipId,s.businessId,a.staffId]);
  if (!membership.rowCount) throw new AuthError("Business access is unavailable.",403,"BUSINESS_ACCESS_DENIED");
}
type RecoveryRow={id:string;business_id:string;branch_id:string;item_id:string;actor_staff_id:string;command_id:string;source_location:string;input_kg:string;recovered_kg:string;waste_kg:string;input_value_minor:string;recovered_value_minor:string;loss_minor:string;packing_expense_id:string|null;packing_expense_minor:string;currency_code:string;note:string;occurred_at:Date};
function view(r:RecoveryRow){return {recoveryId:r.id,businessId:r.business_id,branchId:r.branch_id,itemId:r.item_id,actorStaffId:r.actor_staff_id,commandId:r.command_id,sourceLocation:r.source_location,inputKg:Number(r.input_kg),recoveredKg:Number(r.recovered_kg),wasteKg:Number(r.waste_kg),inputValueMinor:Number(r.input_value_minor),recoveredValueMinor:Number(r.recovered_value_minor),lossMinor:Number(r.loss_minor),packingExpenseId:r.packing_expense_id,packingExpenseMinor:Number(r.packing_expense_minor),currencyCode:r.currency_code,note:r.note,occurredAt:r.occurred_at.toISOString()};}
function fail(e:unknown,reply:FastifyReply){
 if(e instanceof RecoveryError||e instanceof AuthError)return reply.code(e.statusCode).send({error:e.code,message:e.message});
 const pg=e as {code?:string}|null;
 if(pg?.code==="23505"||pg?.code==="23514")return reply.code(409).send({error:"RECOVERY_CONFLICT",message:"Recovery stock or expense evidence changed."});
 throw e;
}
export function registerInventoryRecoveryRoutes(app:FastifyInstance,pool:DatabasePool){
 const endpoint="/v1/inventory/recoveries";
 app.get<{Querystring:Query}>(endpoint,async(request,reply)=>{
  try{
   const s=scope(request.query),a=await actor(pool,request.headers.authorization,s);
   const result=await withTransaction(pool,async c=>{
    await verifyScope(c,s,a,false);
    const items=await c.query<{id:string;name:string;quarantine:string;damaged:string}>(`SELECT i.id,i.name,COALESCE(SUM(m.quantity_delta) FILTER(WHERE m.location_type='QUARANTINE'),0) AS quarantine,COALESCE(SUM(m.quantity_delta) FILTER(WHERE m.location_type='DAMAGED'),0) AS damaged
    FROM catalog_items i LEFT JOIN inventory_movements m ON m.business_id=i.business_id AND m.branch_id=$2 AND m.item_id=i.id AND m.stock_unit_code='kg'
    WHERE i.business_id=$1 AND i.kind='PRODUCT' AND i.track_stock AND i.is_active AND i.stock_unit_code='kg' GROUP BY i.id,i.name ORDER BY i.name,i.id LIMIT 501`,[s.businessId,s.branchId]);
    if(items.rows.length>500)throw new RecoveryError("RECOVERY_LIMIT",409,"More than 500 eligible products; use support-assisted review.");
    const rows=await c.query<RecoveryRow>("SELECT * FROM inventory_recoveries WHERE business_id=$1 AND branch_id=$2 ORDER BY occurred_at DESC,id DESC LIMIT 101",[s.businessId,s.branchId]);
    const expenses=await c.query<{id:string;amount_minor:string;currency_code:string;description:string|null;occurred_at:Date}>(`SELECT e.id,e.amount_minor,e.currency_code,e.description,e.occurred_at FROM expenses e JOIN businesses b ON b.id=e.business_id AND b.currency_code=e.currency_code
    WHERE e.business_id=$1 AND e.branch_id=$2 AND e.status='POSTED' AND e.amount_minor>0 AND e.occurred_at<=now() AND EXISTS(SELECT 1 FROM cashbook_entries c WHERE c.business_id=e.business_id AND c.branch_id=e.branch_id AND c.source_id=e.id AND c.source_type='EXPENSE' AND c.entry_type='EXPENSE' AND c.amount_delta_minor=-e.amount_minor AND c.currency_code=e.currency_code AND c.method=e.method) AND NOT EXISTS(SELECT 1 FROM inventory_recoveries r WHERE r.packing_expense_id=e.id) ORDER BY e.occurred_at DESC,e.id DESC LIMIT 101`,[s.businessId,s.branchId]);
    return {...s,items:items.rows.map(r=>({itemId:r.id,name:r.name,quarantineKg:Number(r.quarantine),damagedKg:Number(r.damaged)})),recoveries:rows.rows.slice(0,100).map(view),hasMore:rows.rows.length>100,packingExpenses:expenses.rows.slice(0,100).map(r=>({expenseId:r.id,amountMinor:Number(r.amount_minor),currencyCode:r.currency_code,description:r.description,occurredAt:r.occurred_at.toISOString()})),hasOlderExpenses:expenses.rows.length>100};
   });
   return reply.header("Cache-Control","private, no-store").send(result);
  }catch(e){return fail(e,reply);}
 });
 app.post<{Querystring:Query;Body:unknown}>(endpoint,async(request,reply)=>{
  try{
   const s=scope(request.query),a=await actor(pool,request.headers.authorization,s),b=object(request.body,["itemId","commandId","sourceLocation","inputKg","recoveredKg","packingExpenseId","note","approved"]);
   const itemId=requiredId(b.itemId),commandId=requiredId(b.commandId),packingExpenseId=b.packingExpenseId===null?null:requiredId(b.packingExpenseId);
   if((b.sourceLocation!=="QUARANTINE"&&b.sourceLocation!=="DAMAGED")||b.approved!==true||typeof b.note!=="string"||!b.note.trim()||b.note.trim().length>500||/[\u0000-\u001f\u007f]/.test(b.note)||typeof b.inputKg!=="number"||typeof b.recoveredKg!=="number")throw new RecoveryError("INVALID_RECOVERY",400,"Confirm measured weights, source and owner/admin approval.");
   const sourceLocation=b.sourceLocation,note=b.note.trim(),inputKg=b.inputKg,recoveredKg=b.recoveredKg;
   try{if(recoveryUnits(inputKg)===0n||recoveryUnits(recoveredKg)>recoveryUnits(inputKg))throw Error();}catch{throw new RecoveryError("INVALID_RECOVERY",400,"Invalid measured weights.");}
   const result=await withTransaction(pool,async c=>{
    // Share the branch lock, then lock catalog and valuation in canonical order.
    await verifyScope(c,s,a,false);
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",["inventory-recovery:"+s.businessId+":"+commandId]);
    const prior=(await c.query<RecoveryRow>("SELECT * FROM inventory_recoveries WHERE business_id=$1 AND command_id=$2",[s.businessId,commandId])).rows[0];
    if(prior){
     if(prior.branch_id!==s.branchId||prior.item_id!==itemId||prior.actor_staff_id!==a.staffId||prior.source_location!==sourceLocation||Number(prior.input_kg)!==inputKg||Number(prior.recovered_kg)!==recoveredKg||prior.packing_expense_id!==packingExpenseId||prior.note!==note)throw new RecoveryError("COMMAND_CONFLICT",409,"Recovery command already used.");
     return {recovery:view(prior),replayed:true};
    }
    const currency=(await c.query<{currency_code:string}>("SELECT currency_code FROM businesses WHERE id=$1 AND status='ACTIVE' FOR SHARE",[s.businessId])).rows[0]?.currency_code;
    if(!currency)throw new RecoveryError("BUSINESS_UNAVAILABLE",404,"Business unavailable.");
    if(!(await c.query("SELECT id FROM catalog_items WHERE id=$1 AND business_id=$2 AND kind='PRODUCT' AND track_stock AND is_active AND stock_unit_code='kg' FOR UPDATE",[itemId,s.businessId])).rowCount)throw new RecoveryError("ITEM_UNAVAILABLE",404,"An active product with kg stock basis is required.");
    let packingExpenseMinor=0;
    if(packingExpenseId){
     const expense=(await c.query<{amount_minor:string}>("SELECT amount_minor FROM expenses WHERE id=$1 AND business_id=$2 AND branch_id=$3 AND currency_code=$4 AND status='POSTED' AND occurred_at<=now() FOR SHARE",[packingExpenseId,s.businessId,s.branchId,currency])).rows[0];
     if(!expense||(await c.query("SELECT 1 FROM inventory_recoveries WHERE packing_expense_id=$1",[packingExpenseId])).rowCount)throw new RecoveryError("EXPENSE_UNAVAILABLE",409,"Select an unused posted packing expense for this branch.");
     packingExpenseMinor=Number(expense.amount_minor);
     if(!Number.isSafeInteger(packingExpenseMinor)||packingExpenseMinor<=0)throw new RecoveryError("EXPENSE_UNAVAILABLE",409,"Packing expense value invalid.");
    }
    const snapshot=await valuationSnapshotForUpdate(c,s,itemId,sourceLocation);
    const journal=Number((await c.query<{balance:string}>("SELECT COALESCE(SUM(quantity_delta),0) AS balance FROM inventory_movements WHERE business_id=$1 AND branch_id=$2 AND item_id=$3 AND stock_unit_code='kg' AND location_type=$4",[s.businessId,s.branchId,itemId,sourceLocation])).rows[0]?.balance);
    if(journal!==snapshot.quantity)throw new RecoveryError("RECOVERY_CONFLICT",409,"Source stock and valuation differ; reconcile first.");
    let plan:ReturnType<typeof planMeasuredRecovery>;
    try{plan=planMeasuredRecovery({sourceKg:snapshot.quantity,sourceValueMinor:snapshot.valueMinor,inputKg,recoveredKg});}catch{throw new RecoveryError("INSUFFICIENT_STOCK",409,"Measured recovery exceeds available source stock.");}
    // Verify destination valuation quantities against the journal as well.
    for(const destination of ["AVAILABLE","WASTE"] as const){
     if(destination==="AVAILABLE"?recoveredKg===0:plan.wasteKg===0)continue;
     const balance=await valuationSnapshotForUpdate(c,s,itemId,destination);
     const qty=Number((await c.query<{balance:string}>("SELECT COALESCE(SUM(quantity_delta),0) AS balance FROM inventory_movements WHERE business_id=$1 AND branch_id=$2 AND item_id=$3 AND stock_unit_code='kg' AND location_type=$4",[s.businessId,s.branchId,itemId,destination])).rows[0]?.balance);
     if(qty!==balance.quantity)throw new RecoveryError("RECOVERY_CONFLICT",409,"Destination stock and valuation differ; reconcile first.");
    }
    const id=randomUUID(),occurredAt=new Date().toISOString();
    const row=(await c.query<RecoveryRow>(`INSERT INTO inventory_recoveries(id,business_id,branch_id,item_id,actor_staff_id,command_id,source_location,input_kg,recovered_kg,waste_kg,input_value_minor,recovered_value_minor,loss_minor,packing_expense_id,packing_expense_minor,currency_code,note,occurred_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING *`,[id,s.businessId,s.branchId,itemId,a.staffId,commandId,sourceLocation,inputKg,recoveredKg,plan.wasteKg,plan.inputValueMinor,plan.recoveredValueMinor,plan.lossMinor,packingExpenseId,packingExpenseMinor,currency,note,occurredAt])).rows[0]!;
    const moves=[{location:sourceLocation as "QUARANTINE"|"DAMAGED",quantity:-inputKg,value:-plan.inputValueMinor,reason:"TRANSFORMATION_INPUT"},{location:"AVAILABLE" as const,quantity:recoveredKg,value:plan.recoveredValueMinor,reason:"TRANSFORMATION_OUTPUT"},{location:"WASTE" as const,quantity:plan.wasteKg,value:0,reason:"WASTAGE"}];
    for(const m of moves){
     if(m.quantity===0)continue;
     await adjustValuation(c,s,itemId,m.location,m.quantity,m.value);
     await c.query(`INSERT INTO inventory_movements(business_id,branch_id,item_id,stock_unit_code,quantity_delta,location_type,reason,reference_type,reference_id,actor_staff_id,idempotency_key,occurred_at) VALUES($1,$2,$3,'kg',$4,$5,$6,'INVENTORY_RECOVERY',$7,$8,$9,$10)`,[s.businessId,s.branchId,itemId,m.quantity,m.location,m.reason,id,a.staffId,"inventory-recovery:"+id+":"+m.location,occurredAt]);
    }
    await c.query(`INSERT INTO audit_events(business_id,branch_id,actor_staff_id,event_type,entity_type,entity_id,correlation_id,payload,occurred_at) VALUES($1,$2,$3,'INVENTORY_RECOVERY_APPROVED','INVENTORY_RECOVERY',$4,$5,$6::jsonb,$7)`,[s.businessId,s.branchId,a.staffId,id,commandId,JSON.stringify({itemId,sourceLocation,...plan,packingExpenseId,packingExpenseMinor,currencyCode:currency}),occurredAt]);
    return {recovery:view(row),replayed:false};
   });
   return reply.header("Cache-Control","private, no-store").code(result.replayed?200:201).send(result);
  }catch(e){return fail(e,reply);}
 });
}
