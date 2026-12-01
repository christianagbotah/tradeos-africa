import type {FastifyInstance} from "fastify";
import type {SyncReviewResponse,DeviceReceiptEvidenceResponse,DeviceReceiptEvidenceItem} from "@tradeos/contracts";
import {authenticateAccessToken,AuthError} from "./auth/security.js";
import {requireBusinessRole} from "./auth/authorization.js";
import {withTransaction,type DatabasePool} from "./db.js";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TYPES=new Set(["SALE_CREATE","RETURN_CREATE","REFUND_CREATE","EXCHANGE_CREATE","PURCHASE_RECEIVE_CREATE","PURCHASE_RETURN_CREATE","CUSTOMER_PAYMENT_CREATE","SUPPLIER_PAYMENT_CREATE","EXPENSE_CREATE","CASHBOOK_ADJUSTMENT_CREATE","INVENTORY_ADJUSTMENT_CREATE","MONEY_TRANSFER_CREATE","MONEY_RECONCILIATION_CREATE","MONEY_RECONCILIATION_RESOLVE","OPERATING_DAY_OPEN_CREATE","OPERATING_DAY_CLOSE_CREATE","SHIFT_OPEN_CREATE","SHIFT_CLOSE_CREATE","CATALOG_ITEM_CREATE","CATALOG_ITEM_UPDATE","CATALOG_ITEM_ARCHIVE","CATALOG_ITEM_REACTIVATE","CUSTOMER_CREATE","CUSTOMER_UPDATE","SUPPLIER_CREATE","SUPPLIER_UPDATE"]);
export function registerSyncReviewRoutes(app:FastifyInstance,pool:DatabasePool){
 // A lookup, not a mutation/recovery endpoint. Reference IDs are submitted in
 // the body, never in a URL; client identity comes exclusively from auth.
 app.post<{Body:{businessId?:unknown;branchId?:unknown;clientMutationIds?:unknown}}>("/v1/sync/device-receipt-evidence",async(request,reply)=>{
  reply.header("Cache-Control","private, no-store, max-age=0");
  try{
   const auth=await authenticateAccessToken(pool,request.headers.authorization);
   const body=request.body;
   const businessId=body?.businessId,branchId=body?.branchId,ids=body?.clientMutationIds;
   if(typeof businessId!=="string"||!UUID.test(businessId)||typeof branchId!=="string"||!UUID.test(branchId)||!Array.isArray(ids)||ids.length===0||ids.length>20||ids.some(id=>typeof id!=="string"||!/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(id))||new Set(ids).size!==ids.length||Object.keys(body).some(k=>!["businessId","branchId","clientMutationIds"].includes(k)))return reply.code(400).send({error:"DEVICE_RECEIPT_SCOPE_INVALID"});
   await requireBusinessRole(pool,auth,businessId,["OWNER","ADMIN","MANAGER","ACCOUNTANT"]);
   const result=await withTransaction(pool,async tx=>{
    await tx.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const membership=await tx.query(`SELECT 1 FROM business_memberships m JOIN businesses b ON b.id=m.business_id AND b.status='ACTIVE'
      JOIN auth_sessions s ON s.user_id=m.user_id AND s.id=$3 AND s.revoked_at IS NULL AND s.access_expires_at>now() AND s.device_key=$4
      WHERE m.business_id=$1 AND m.user_id=$2 AND m.status='ACTIVE' AND m.role IN ('OWNER','ADMIN','MANAGER','ACCOUNTANT')`,[businessId,auth.userId,auth.sessionId,auth.deviceKey]);
    if(!membership.rowCount)throw new AuthError("Business access is unavailable",403,"BUSINESS_ACCESS_DENIED");
    const branch=await tx.query("SELECT 1 FROM branches WHERE business_id=$1 AND id=$2 AND is_active=true",[businessId,branchId]);
    if(!branch.rowCount)throw new AuthError("Branch unavailable",404,"BRANCH_NOT_FOUND");
    const rows=(await tx.query<{client_mutation_id:string;mutation_type:string;status:string;received_at:Date}>(`SELECT client_mutation_id,mutation_type,status,received_at
      FROM sync_mutations WHERE business_id=$1 AND branch_id=$2 AND client_id=$3 AND client_mutation_id=ANY($4::text[])`,[businessId,branchId,auth.deviceKey,ids])).rows;
    const byId=new Map(rows.map(r=>[r.client_mutation_id,r]));
    const items:DeviceReceiptEvidenceItem[]=ids.map((clientMutationId:string)=>{
     const row=byId.get(clientMutationId);
     if(!row)return {clientMutationId,receiptStatus:"NOT_FOUND_ON_DEVICE",mutationType:null,receivedAt:null};
     const status=row.status==="APPLIED"||row.status==="RECEIVED"||row.status==="REJECTED"?row.status:"REVIEW_REQUIRED";
     return {clientMutationId,receiptStatus:status,mutationType:TYPES.has(row.mutation_type)?row.mutation_type:"OTHER",receivedAt:row.received_at.toISOString()};
    });
    const evidence:DeviceReceiptEvidenceResponse={businessId,branchId,generatedAt:new Date().toISOString(),items,canReplay:false,canDiscard:false};
    return evidence;
   });
   return reply.send(result);
  }catch(error){
   if(error instanceof AuthError)return reply.code(error.statusCode).send({error:error.code,message:error.message});
   request.log.error({event:"DEVICE_RECEIPT_EVIDENCE_FAILED"});
   return reply.code(503).send({error:"DEVICE_RECEIPT_EVIDENCE_UNAVAILABLE"});
  }
 });
 app.get<{Querystring:{businessId?:string;branchId?:string}}>("/v1/sync/review",async(request,reply)=>{
  reply.header("Cache-Control","private, no-store, max-age=0");
  try{
   const auth=await authenticateAccessToken(pool,request.headers.authorization);
   const {businessId,branchId}=request.query;
   if(!businessId||!branchId||!UUID.test(businessId)||!UUID.test(branchId))return reply.code(400).send({error:"SYNC_REVIEW_SCOPE_REQUIRED"});
   await requireBusinessRole(pool,auth,businessId,["OWNER","ADMIN","MANAGER","ACCOUNTANT"]);
   // Repeat scope inside the same snapshot as both aggregates and rows.
   const data=await withTransaction(pool,async tx=>{
    await tx.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const membership=await tx.query(`SELECT 1 FROM business_memberships m JOIN businesses b ON b.id=m.business_id AND b.status='ACTIVE'
     WHERE m.business_id=$1 AND m.user_id=$2 AND m.status='ACTIVE' AND m.role IN ('OWNER','ADMIN','MANAGER','ACCOUNTANT')`,[businessId,auth.userId]);
    if(!membership.rowCount)throw new AuthError("Business access is unavailable",403,"BUSINESS_ACCESS_DENIED");
    const branch=await tx.query("SELECT 1 FROM branches WHERE business_id=$1 AND id=$2 AND is_active=true",[businessId,branchId]);
    if(!branch.rowCount)throw new AuthError("Branch unavailable",404,"BRANCH_NOT_FOUND");
    const aggregate=(await tx.query<{count:string;oldest:Date|null}>(`SELECT count(*)::text AS count,min(received_at) AS oldest
      FROM sync_mutations WHERE business_id=$1 AND branch_id=$2 AND status='RECEIVED'`,[businessId,branchId])).rows[0]!;
    const count=Number(aggregate.count);
    if(!Number.isSafeInteger(count)||count<0)throw Error("Unsupported receipt count");
    const rows=(await tx.query<{id:string;mutation_type:string;received_at:Date}>(`SELECT id,mutation_type,received_at FROM sync_mutations
      WHERE business_id=$1 AND branch_id=$2 AND status='RECEIVED' ORDER BY received_at,id LIMIT 50`,[businessId,branchId])).rows;
    const result:SyncReviewResponse={businessId,branchId,generatedAt:new Date().toISOString(),pendingCount:count,oldestReceivedAt:aggregate.oldest?.toISOString()??null,
     items:rows.map(row=>({id:row.id,mutationType:TYPES.has(row.mutation_type)?row.mutation_type:"OTHER",receivedAt:row.received_at.toISOString(),disposition:"REVIEW_REQUIRED"})),
     truncated:count>rows.length,canReplay:false};
    return result;
   });
   return reply.send(data);
  }catch(error){
   if(error instanceof AuthError)return reply.code(error.statusCode).send({error:error.code,message:error.message});
   request.log.error({event:"SYNC_REVIEW_FAILED"});
   return reply.code(503).send({error:"SYNC_REVIEW_UNAVAILABLE",message:"Receipt review is unavailable."});
  }
 });
}
