import type {FastifyInstance} from "fastify";
import type {SyncReviewResponse} from "@tradeos/contracts";
import {authenticateAccessToken,AuthError} from "./auth/security.js";
import {requireBusinessRole} from "./auth/authorization.js";
import {withTransaction,type DatabasePool} from "./db.js";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TYPES=new Set(["SALE_CREATE","RETURN_CREATE","REFUND_CREATE","EXCHANGE_CREATE","PURCHASE_RECEIVE_CREATE","PURCHASE_RETURN_CREATE","CUSTOMER_PAYMENT_CREATE","SUPPLIER_PAYMENT_CREATE","EXPENSE_CREATE","CASHBOOK_ADJUSTMENT_CREATE","INVENTORY_ADJUSTMENT_CREATE","MONEY_TRANSFER_CREATE","MONEY_RECONCILIATION_CREATE","MONEY_RECONCILIATION_RESOLVE","OPERATING_DAY_OPEN_CREATE","OPERATING_DAY_CLOSE_CREATE","SHIFT_OPEN_CREATE","SHIFT_CLOSE_CREATE","CATALOG_ITEM_CREATE","CATALOG_ITEM_UPDATE","CATALOG_ITEM_ARCHIVE","CATALOG_ITEM_REACTIVATE","CUSTOMER_CREATE","CUSTOMER_UPDATE","SUPPLIER_CREATE","SUPPLIER_UPDATE"]);
export function registerSyncReviewRoutes(app:FastifyInstance,pool:DatabasePool){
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
