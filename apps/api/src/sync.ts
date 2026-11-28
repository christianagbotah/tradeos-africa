import { applyReconciliationMutation, type ReconciliationPayload } from "./commerce/reconciliation.js";
import { applyTreasuryMutation, type TreasuryPayload } from "./commerce/treasury.js";
import { applyCashbookMutation, CashbookError, type CashbookMutationPayload } from "./commerce/cashbook.js";
import { applyPurchaseReturnMutation, type PurchaseReturnPayload } from "./commerce/purchase-returns.js";
import { applyPurchaseReceiveMutation, applySupplierPaymentMutation, PurchaseMutationError, type PurchaseReceiveMutationPayload, type SupplierPaymentPayload } from "./commerce/purchases.js";
import type {
  ClientMutation,
  CustomerCreateInput,
  CustomerUpdateInput,
  MutationResult,
  SupplierCreateInput,
  SupplierUpdateInput,
  SyncPushRequest,
  SyncResponse,
} from "@tradeos/contracts";
import {
  applyCustomerPaymentMutation,
  CustomerCreditError,
  type CustomerPaymentMutationPayload,
} from "./commerce/customer-credit.js";
import { applyReturnMutation, applyReturnMutationInTransaction, ReturnMutationError, type ReturnMutationPayload } from "./commerce/returns.js";
import { applySaleMutation, applySaleMutationInTransaction, SaleMutationError, type SaleMutationPayload } from "./commerce/sales.js";
import {PriceRuleError} from "./commerce/price-rules.js";
import {ShiftSalePolicyError} from "./operations/shift-sale-policy.js";
import { applyExchangeMutation, ExchangeMutationError, type ExchangeMutationPayload } from "./commerce/exchanges.js";
import { applyInventoryAdjustmentMutation, InventoryAdjustmentError, type InventoryAdjustmentMutationPayload } from "./commerce/inventory-adjustments.js";
import { type BusinessAccess, type BusinessRole } from "./auth/authorization.js";
import { AuthError } from "./auth/security.js";
import {
  CatalogError,
  createCatalogItem,
  updateCatalogItem,
  type CreateCatalogItemBody,
  type UpdateCatalogItemBody,
} from "./catalog-service.js";
import {
  createCustomer,
  updateCustomer,
  CustomerServiceError,
  CUSTOMER_WRITE_ROLES,
} from "./customer-service.js";
import {
  createSupplier,
  updateSupplier,
  SupplierServiceError,
  SUPPLIER_WRITE_ROLES,
} from "./supplier-service.js";
import type { DatabaseClient, DatabasePool } from "./db.js";

const MAX_BATCH_SIZE = 100;
const CATALOG_WRITE_ROLES: readonly BusinessRole[] = ["OWNER", "ADMIN", "MANAGER", "INVENTORY"];
const CATALOG_MUTATIONS = new Set(["CATALOG_ITEM_CREATE", "CATALOG_ITEM_UPDATE", "CATALOG_ITEM_ARCHIVE", "CATALOG_ITEM_REACTIVATE"]);
const CUSTOMER_MUTATIONS = new Set(["CUSTOMER_CREATE", "CUSTOMER_UPDATE"]);
const SUPPLIER_MUTATIONS = new Set(["SUPPLIER_CREATE", "SUPPLIER_UPDATE"]);
// Once accepted, a sale, refund, exchange or stock adjustment must never be
// silently reinterpreted as a *different* financial request with the same ID.
const ATOMIC_OPERATIONS_TYPES = new Set([
  "MONEY_TRANSFER_CREATE","MONEY_RECONCILIATION_CREATE","MONEY_RECONCILIATION_RESOLVE",
  "OPERATING_DAY_OPEN_CREATE","OPERATING_DAY_CLOSE_CREATE","SHIFT_OPEN_CREATE","SHIFT_CLOSE_CREATE",
]);
const STRICT_FINANCIAL_REPLAY_TYPES = new Set([
  ...ATOMIC_OPERATIONS_TYPES,
  "SALE_CREATE", "RETURN_CREATE", "REFUND_CREATE", "EXCHANGE_CREATE", "INVENTORY_ADJUSTMENT_CREATE",
  "CUSTOMER_PAYMENT_CREATE","SUPPLIER_PAYMENT_CREATE","PURCHASE_RECEIVE_CREATE","PURCHASE_RETURN_CREATE",
  "EXPENSE_CREATE","CASHBOOK_ADJUSTMENT_CREATE",
]);
type StoredStatus = "RECEIVED" | "APPLIED" | "REJECTED";

class MasterDataSyncError extends Error {
  constructor(message: string, readonly code = "MASTER_DATA_SYNC_INVALID", readonly statusCode = 400) {
    super(message);
  }
}

export class SyncRequestError extends Error {
  constructor(message: string, readonly statusCode = 400) {
    super(message);
  }
}

export async function ingestSyncBatch(pool: DatabasePool, request: SyncPushRequest): Promise<SyncResponse> {
  if (!Array.isArray(request.mutations)) throw new SyncRequestError("mutations must be an array");
  if (request.mutations.length > MAX_BATCH_SIZE) {
    throw new SyncRequestError(`A sync batch may contain at most ${MAX_BATCH_SIZE} mutations`, 413);
  }

  const mutationResults: MutationResult[] = [];
  for (const mutation of request.mutations) mutationResults.push(await ingestMutation(pool, mutation));

  return {
    mutationResults,
    events: [],
    ...(request.cursor ? { nextCursor: request.cursor } : {}),
  };
}

/** Only PO-linked receipts use strict semantic replay validation.
 * Ordinary offline mutations preserve their established retry behavior.
 * occurredAt and authenticated actor fields are not economic receipt content.
 */
function poLinkedReplaySignature(payload:unknown):string|null {
  if (!payload || typeof payload!=="object" || Array.isArray(payload)) return null;
  const body=payload as Record<string,unknown>;
  if (typeof body.purchaseOrderId!=="string" || !body.purchaseOrderId) return null;
  const lines=Array.isArray(body.lines)?body.lines.map(value=>{
    const line=value && typeof value==="object" && !Array.isArray(value)
      ? value as Record<string,unknown>:{};
    return JSON.stringify([
      line.purchaseOrderLineId,line.itemId,line.purchaseUnitCode,
      line.quantity,line.unitCostMinor,
    ]);
  }).sort():[];
  return JSON.stringify([
    body.purchaseOrderId,body.supplierId,
    body.settlementMethod??"SUPPLIER_CREDIT",
    typeof body.supplierReference==="string"?body.supplierReference.trim():"",
    body.moneyAccountId??null,lines,
  ]);
}

/** Stable financial payload comparison despite PostgreSQL jsonb key ordering
 * and changes to server-enriched, authenticated staff attribution on retry.
 * Unlike occurredAt or actor IDs, amounts, quantities, dispositions, methods,
 * targets and note/reason fields are part of the immutable transaction.
 */
function financialReplaySignature(mutationType: string, payload: unknown): string | null {
  if (!STRICT_FINANCIAL_REPLAY_TYPES.has(mutationType)) return null;
  const excluded = mutationType === "SALE_CREATE"
    ? new Set(["cashierStaffId", "cashierMembershipId"])
    : mutationType === "CUSTOMER_PAYMENT_CREATE" || mutationType === "PURCHASE_RECEIVE_CREATE" ? new Set(["receivedByStaffId"])
    : mutationType === "SUPPLIER_PAYMENT_CREATE" ? new Set(["paidByStaffId","receivedByStaffId"])
    : mutationType === "PURCHASE_RETURN_CREATE" ? new Set(["returnedByStaffId"])
    : (ATOMIC_OPERATIONS_TYPES.has(mutationType)||["EXPENSE_CREATE","CASHBOOK_ADJUSTMENT_CREATE"].includes(mutationType)) ? new Set(["actorStaffId","actorRole"])
    : mutationType === "INVENTORY_ADJUSTMENT_CREATE"
      ? new Set(["actorStaffId"])
      : new Set(["initiatedByStaffId", "approvedByStaffId", "actorStaffId"]);
  const sorted = (value: unknown, depth = 0): unknown => {
    if (depth > 32) throw new SyncRequestError("Financial mutation payload nesting exceeds limit");
    if (Array.isArray(value)) return value.map((part) => sorted(part, depth + 1));
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([key]) => !excluded.has(key))
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, part]) => [key, sorted(part, depth + 1)]),
    );
  };
  return JSON.stringify(sorted(payload));
}

async function ingestMutation(pool: DatabasePool, mutation: ClientMutation): Promise<MutationResult> {
  assertMutationShape(mutation);
  const serverReceivedAt = new Date().toISOString();
  const client = await pool.connect();
  let insertedNew = false;
  const atomicSale=mutation.mutationType==="SALE_CREATE";
  const atomicReturn=mutation.mutationType==="RETURN_CREATE"||mutation.mutationType==="REFUND_CREATE";
  const atomicExchange=mutation.mutationType==="EXCHANGE_CREATE";
  const atomicCreditPurchase=["CUSTOMER_PAYMENT_CREATE","SUPPLIER_PAYMENT_CREATE","PURCHASE_RECEIVE_CREATE","PURCHASE_RETURN_CREATE"].includes(mutation.mutationType);
  const atomicCashbook=["EXPENSE_CREATE","CASHBOOK_ADJUSTMENT_CREATE"].includes(mutation.mutationType);
  const atomicOperations=ATOMIC_OPERATIONS_TYPES.has(mutation.mutationType);
  const atomicInventory=mutation.mutationType==="INVENTORY_ADJUSTMENT_CREATE";

  try {
    await client.query("BEGIN");
    // Sales use business-wide economic IDs, while sync receipts also include a
    // device key. Serialize new sales across devices before claiming a receipt.
    if(atomicSale||atomicReturn||atomicExchange){
      const ids=atomicExchange?[
        "tradeos-exchange:"+mutation.businessId+":"+mutation.clientMutationId,
        "tradeos-return:"+mutation.businessId+":"+mutation.clientMutationId+":return",
        "tradeos-sale:"+mutation.businessId+":"+mutation.clientMutationId+":replacement"
      ]:[(atomicSale?"tradeos-sale:":"tradeos-return:")+mutation.businessId+":"+mutation.clientMutationId];
      for(const key of ids.sort())await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[key]);
    }
    if(atomicCreditPurchase){
      // Purchase and supplier payment share a supplier-ledger economic namespace.
      const namespace=mutation.mutationType==="CUSTOMER_PAYMENT_CREATE"?"customer-credit:":"supplier-ledger:";
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
        ["tradeos-"+namespace+mutation.businessId+":"+mutation.clientMutationId]);
    }
    if(atomicCashbook)await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
      ["tradeos-cashbook:"+mutation.businessId+":"+mutation.clientMutationId]);
    if(atomicOperations||atomicInventory)await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
      ["tradeos-"+(atomicInventory?"inventory:":"operations-receipt:")+mutation.businessId+":"+mutation.clientMutationId]);
    const inserted = await client.query<{
      status: StoredStatus;
      result_payload: unknown | null;
      received_at: Date;
    }>(
      `INSERT INTO sync_mutations (
         business_id,branch_id,client_id,client_mutation_id,mutation_type,request_payload,status
       ) VALUES ($1,$2,$3,$4,$5,$6::jsonb,'RECEIVED')
       ON CONFLICT (business_id,client_id,client_mutation_id) DO NOTHING
       RETURNING status,result_payload,received_at`,
      [mutation.businessId, mutation.branchId ?? null, mutation.clientId, mutation.clientMutationId,
       mutation.mutationType, JSON.stringify(mutation)],
    );

    insertedNew = (inserted.rowCount ?? 0) === 1;
    if (!insertedNew) {
      const existing = await client.query<{
        status: StoredStatus; result_payload: unknown | null; received_at: Date;
        id:string;request_payload:ClientMutation;branch_id:string|null;mutation_type:string;same_request:boolean;recovery_claimed:boolean;
      }>(
        `SELECT id,status,result_payload,received_at,request_payload,branch_id,mutation_type,
                request_payload=$4::jsonb AS same_request,
                EXISTS (SELECT 1 FROM audit_events a WHERE a.business_id=sync_mutations.business_id
                  AND a.entity_type='SYNC_MUTATION' AND a.entity_id=sync_mutations.id
                  AND a.event_type='LEGACY_PURCHASE_RECOVERY_CLAIMED') AS recovery_claimed
           FROM sync_mutations
         WHERE business_id=$1 AND client_id=$2 AND client_mutation_id=$3 FOR UPDATE`,
        [mutation.businessId, mutation.clientId, mutation.clientMutationId, JSON.stringify(mutation)],
      );
      const prior = existing.rows[0];
      if (!prior) throw new Error("Idempotent mutation record disappeared during transaction");
      if (prior.recovery_claimed && (!prior.same_request || prior.branch_id !== (mutation.branchId ?? null) ||
          mutation.mutationType !== prior.mutation_type)) {
        await client.query("COMMIT");
        return rejection(mutation.clientMutationId,serverReceivedAt,"PURCHASE_REPLAY_CONFLICT",
          new Error("The recovered purchase receipt ID belongs to its original request."));
      }
      const existingPO=poLinkedReplaySignature(prior.request_payload?.payload);
      const incomingPO=poLinkedReplaySignature(mutation.payload);
      const changedLinkedPO=(existingPO!==null||incomingPO!==null) &&
        (existingPO!==incomingPO || prior.mutation_type!==mutation.mutationType ||
          prior.branch_id!==(mutation.branchId??null));
      const previousFinancial = financialReplaySignature(prior.mutation_type, prior.request_payload?.payload);
      const incomingFinancial = financialReplaySignature(mutation.mutationType, mutation.payload);
      const changedFinancial = (previousFinancial !== null || incomingFinancial !== null) &&
        (previousFinancial !== incomingFinancial || prior.mutation_type !== mutation.mutationType ||
          prior.branch_id !== (mutation.branchId ?? null));
      // Only the precise historical missing-settlement failure is eligible.
      // Compare the entire server-enriched JSONB request (including the original
      // timestamp and authenticated actor). Never apply a stored actor or a
      // modified receipt. The row lock serializes concurrent recovery claims.
      if (!changedLinkedPO && prior.status === "REJECTED" &&
          isLegacyPurchaseSettlementRejection(prior.mutation_type, prior.request_payload, prior.result_payload)) {
        if (!prior.same_request || !mutation.branchId || prior.branch_id !== mutation.branchId ||
            mutation.mutationType !== "PURCHASE_RECEIVE_CREATE") {
          await client.query("COMMIT");
          return rejection(mutation.clientMutationId, serverReceivedAt, "PURCHASE_REPLAY_CONFLICT",
            new Error("The historical purchase receipt must be retried with its original authorized request."));
        }
        const claimed = await client.query(
          `UPDATE sync_mutations SET status='RECEIVED',result_payload=NULL,applied_at=NULL
           WHERE id=$1 AND status='REJECTED' AND NOT EXISTS (
             SELECT 1 FROM audit_events WHERE business_id=$2 AND entity_type='SYNC_MUTATION'
               AND entity_id=$1 AND event_type='LEGACY_PURCHASE_RECOVERY_CLAIMED'
           ) RETURNING id`,
          [prior.id, mutation.businessId],
        );
        if (claimed.rowCount === 1) {
          const actor = (mutation.payload as PurchaseReceiveMutationPayload).receivedByStaffId;
          await client.query(
            `INSERT INTO audit_events (business_id,branch_id,actor_staff_id,event_type,entity_type,entity_id,correlation_id,payload)
             VALUES ($1,$2,$3,'LEGACY_PURCHASE_RECOVERY_CLAIMED','SYNC_MUTATION',$4,$5,$6::jsonb)`,
            [mutation.businessId, mutation.branchId, actor, prior.id, mutation.clientMutationId,
             JSON.stringify({ previousError: prior.result_payload, recoverySettlement: "SUPPLIER_CREDIT" })],
          );
          // Keep the claim, audit, inventory, payable and sync acknowledgement
          // in this same transaction. On crash, all roll back together.
          // Revalidate the actor's current membership under lock before posting.
          const authorized = await client.query(
            `SELECT m.id FROM business_memberships m JOIN staff s
               ON s.id=m.staff_id AND s.business_id=m.business_id
             JOIN businesses b ON b.id=m.business_id
             WHERE m.business_id=$1 AND m.staff_id=$2 AND m.status='ACTIVE'
               AND s.is_active=true AND b.status='ACTIVE'
               AND m.role IN ('OWNER','ADMIN','MANAGER','INVENTORY','ACCOUNTANT')
             FOR SHARE OF m,s,b`,
            [mutation.businessId,actor],
          );
          if (!authorized.rowCount) throw new AuthError("Purchase recovery access is unavailable",403,"BUSINESS_ACCESS_DENIED");
          await client.query("SAVEPOINT legacy_receipt_post");
          let recoveryResult: unknown;
          let status: "APPLIED" | "REJECTED" = "APPLIED";
          try {
            recoveryResult = await applyPurchaseReceiveMutation(pool, {
              businessId: mutation.businessId, branchId: mutation.branchId,
              clientMutationId: mutation.clientMutationId, occurredAt: mutation.occurredAt,
              requireNewReceipt: true,
            }, mutation.payload as PurchaseReceiveMutationPayload, client);
            await client.query("RELEASE SAVEPOINT legacy_receipt_post");
          } catch (error) {
            // A known business rejection remains auditable. Unexpected failures
            // roll back the entire recovery so the original request can retry.
            if (!(error instanceof PurchaseMutationError)) throw error;
            await client.query("ROLLBACK TO SAVEPOINT legacy_receipt_post");
            await client.query("RELEASE SAVEPOINT legacy_receipt_post");
            status = "REJECTED";
            recoveryResult = { errorCode: error.code, errorMessage: error.message };
          }
          const acknowledged = await client.query(
            `UPDATE sync_mutations SET status=$2,result_payload=$3::jsonb,applied_at=now()
             WHERE id=$1 AND status='RECEIVED'`,
            [prior.id,status,JSON.stringify(recoveryResult)],
          );
          if (acknowledged.rowCount !== 1) throw new Error("Legacy receipt acknowledgement lost");
          await client.query("COMMIT");
          return {
            clientMutationId:mutation.clientMutationId,status,serverReceivedAt:prior.received_at.toISOString(),
            result:recoveryResult,
            ...(status==="REJECTED"&&isErrorPayload(recoveryResult)?recoveryResult:{}),
          };
        }
      }
      await client.query("COMMIT");
      if(changedLinkedPO)return rejection(mutation.clientMutationId,serverReceivedAt,
        "PURCHASE_REPLAY_CONFLICT",
        new Error("A supplier-order receipt with this mutation ID was already submitted with different content"));
      if(changedFinancial)return rejection(mutation.clientMutationId,serverReceivedAt,
        prior.mutation_type==="PURCHASE_RECEIVE_CREATE"||mutation.mutationType==="PURCHASE_RECEIVE_CREATE"?"PURCHASE_REPLAY_CONFLICT":"FINANCIAL_REPLAY_CONFLICT",
        new Error("This sale, refund, exchange or stock adjustment ID already belongs to another set of transaction details. Review the original posting before attempting a new operation."));
      return {
        clientMutationId: mutation.clientMutationId,
        status: prior.status,
        serverReceivedAt: prior.received_at.toISOString(),
        ...(prior.result_payload !== null ? { result: prior.result_payload } : {}),
        ...(prior.status === "REJECTED" && isErrorPayload(prior.result_payload)
          ? { errorCode: prior.result_payload.errorCode, errorMessage: prior.result_payload.errorMessage }
          : {}),
      };
    }

    if(atomicSale||atomicReturn||atomicExchange||atomicCreditPurchase||atomicCashbook||atomicOperations||atomicInventory){
      const result=atomicSale
        ? await applyNewSaleAndAcknowledge(client,mutation,serverReceivedAt)
        : atomicReturn
          ? await applyNewReturnAndAcknowledge(client,mutation,serverReceivedAt)
          : atomicExchange
            ? await applyNewExchangeAndAcknowledge(pool,client,mutation,serverReceivedAt)
            : atomicCashbook?await applyNewCashbookAndAcknowledge(pool,client,mutation,serverReceivedAt)
            : atomicOperations||atomicInventory
              ? await applyNewOperationalAndAcknowledge(pool,client,mutation,serverReceivedAt)
              : await applyNewCreditPurchaseAndAcknowledge(pool,client,mutation,serverReceivedAt);
      await client.query("COMMIT");
      return result;
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    // A database/acknowledgement failure is not a final sale rejection. Roll
    // back the whole new sale and let the client retry the exact same ID. If
    // COMMIT succeeded but its response was lost, the committed receipt wins.
    if(atomicSale||atomicReturn||atomicExchange||((atomicCashbook||atomicCreditPurchase||atomicOperations||atomicInventory)&&insertedNew))throw error;
    return rejection(mutation.clientMutationId, serverReceivedAt, "SYNC_INGEST_FAILED", error);
  } finally {
    client.release();
  }

  if (!insertedNew) {
    return { clientMutationId: mutation.clientMutationId, status: "RECEIVED", serverReceivedAt };
  }

  try {
    const result = await applyMutation(pool, mutation);
    await pool.query(
      `UPDATE sync_mutations SET status='APPLIED',result_payload=$4::jsonb,applied_at=now()
       WHERE business_id=$1 AND client_id=$2 AND client_mutation_id=$3`,
      [mutation.businessId, mutation.clientId, mutation.clientMutationId, JSON.stringify(result)],
    );
    return { clientMutationId: mutation.clientMutationId, status: "APPLIED", serverReceivedAt, result };
  } catch (error) {
    const code = error instanceof CashbookError
      || error instanceof PriceRuleError
      || error instanceof SaleMutationError
      || error instanceof ShiftSalePolicyError
      || error instanceof ReturnMutationError
      || error instanceof ExchangeMutationError
      || error instanceof CustomerCreditError
      || error instanceof PurchaseMutationError
      || error instanceof InventoryAdjustmentError
      || error instanceof CatalogError
      || error instanceof CustomerServiceError
      || error instanceof SupplierServiceError
      || error instanceof MasterDataSyncError
      || error instanceof AuthError
      ? error.code
      : "MUTATION_APPLY_FAILED";
    const message = error instanceof Error ? error.message : "Unknown mutation application error";
    const result = { errorCode: code, errorMessage: message };
    await pool.query(
      `UPDATE sync_mutations SET status='REJECTED',result_payload=$4::jsonb,applied_at=now()
       WHERE business_id=$1 AND client_id=$2 AND client_mutation_id=$3`,
      [mutation.businessId, mutation.clientId, mutation.clientMutationId, JSON.stringify(result)],
    );
    return {
      clientMutationId: mutation.clientMutationId,
      status: "REJECTED",
      serverReceivedAt,
      errorCode: code,
      errorMessage: message,
      result,
    };
  }
}


/** New sales only. Historical RECEIVED rows remain untouched until reconciled. */
async function applyNewSaleAndAcknowledge(client:DatabaseClient,mutation:ClientMutation,serverReceivedAt:string):Promise<MutationResult>{
  await client.query("SAVEPOINT new_sale_post");
  let status:"APPLIED"|"REJECTED"="APPLIED";
  let result:unknown;
  try{
    if(!mutation.branchId)throw new SaleMutationError("branchId is required");
    // Never return another device's sale as the success of a different sync
    // request. Also refuse ambiguous historical economic IDs without proof.
    const collision=await client.query(`SELECT 1 FROM sync_mutations WHERE business_id=$1 AND client_mutation_id=$2
      AND client_id<>$3 AND mutation_type='SALE_CREATE' LIMIT 1`,[mutation.businessId,mutation.clientMutationId,mutation.clientId]);
    if(collision.rowCount)throw new SaleMutationError("Sale identifier already belongs to another device. Review the original transaction.","SALE_DEVICE_REPLAY_CONFLICT");
    const sale=await applySaleMutationInTransaction(client,{businessId:mutation.businessId,branchId:mutation.branchId,
      clientMutationId:mutation.clientMutationId,occurredAt:mutation.occurredAt},mutation.payload as SaleMutationPayload);
    if(sale.idempotentReplay)throw new SaleMutationError("Existing sale requires reconciliation before reuse of this identifier.","SALE_DEVICE_REPLAY_CONFLICT");
    result=sale;
    await client.query("RELEASE SAVEPOINT new_sale_post");
  }catch(error){
    // Only recognized domain/authorization errors are terminal. SQL errors,
    // disconnects and unknown failures roll back both posting and receipt.
    if(!(error instanceof SaleMutationError||error instanceof ShiftSalePolicyError||error instanceof PriceRuleError||
      error instanceof CustomerCreditError||error instanceof CashbookError||error instanceof AuthError))throw error;
    await client.query("ROLLBACK TO SAVEPOINT new_sale_post");
    await client.query("RELEASE SAVEPOINT new_sale_post");
    status="REJECTED";result={errorCode:error.code,errorMessage:error.message};
  }
  const acknowledged=await client.query(`UPDATE sync_mutations SET status=$4,result_payload=$5::jsonb,applied_at=now()
    WHERE business_id=$1 AND client_id=$2 AND client_mutation_id=$3 AND status='RECEIVED'`,
    [mutation.businessId,mutation.clientId,mutation.clientMutationId,status,JSON.stringify(result)]);
  if(acknowledged.rowCount!==1)throw new Error("Sale acknowledgement lost");
  return {clientMutationId:mutation.clientMutationId,status,serverReceivedAt,result,
    ...(status==="REJECTED"&&isErrorPayload(result)?result:{})};
}

/** New return/refund receipts share the economic transaction. Historical
 * RECEIVED receipts are deliberately not reapplied. Both aliases use one
 * economic ID namespace and refuse an unrelated existing return. */
async function applyNewReturnAndAcknowledge(client:DatabaseClient,mutation:ClientMutation,serverReceivedAt:string):Promise<MutationResult>{
  await client.query("SAVEPOINT new_return_post");
  let status:"APPLIED"|"REJECTED"="APPLIED";
  let result:unknown;
  try{
    if(!mutation.branchId)throw new ReturnMutationError("branchId is required");
    const collision=await client.query(`SELECT 1 FROM sync_mutations WHERE business_id=$1 AND client_mutation_id=$2
      AND client_id<>$3 AND mutation_type IN ('RETURN_CREATE','REFUND_CREATE') LIMIT 1`,
      [mutation.businessId,mutation.clientMutationId,mutation.clientId]);
    if(collision.rowCount)throw new ReturnMutationError("Return identifier already belongs to another device. Review the original transaction.","RETURN_DEVICE_REPLAY_CONFLICT");
    const returned=await applyReturnMutationInTransaction(client,{businessId:mutation.businessId,branchId:mutation.branchId,
      clientMutationId:mutation.clientMutationId,occurredAt:mutation.occurredAt},mutation.payload as ReturnMutationPayload);
    if(returned.idempotentReplay)throw new ReturnMutationError("Existing return requires reconciliation before reuse of this identifier.","RETURN_DEVICE_REPLAY_CONFLICT");
    result=returned;
    await client.query("RELEASE SAVEPOINT new_return_post");
  }catch(error){
    // Missing inserts indicate an unexpected posting failure, not a rejection.
    if(!(error instanceof ReturnMutationError)||["RETURN_CREATE_FAILED","RETURN_LINE_CREATE_FAILED"].includes(error.code))throw error;
    await client.query("ROLLBACK TO SAVEPOINT new_return_post");
    await client.query("RELEASE SAVEPOINT new_return_post");
    status="REJECTED";result={errorCode:error.code,errorMessage:error.message};
  }
  const acknowledged=await client.query(`UPDATE sync_mutations SET status=$4,result_payload=$5::jsonb,applied_at=now()
    WHERE business_id=$1 AND client_id=$2 AND client_mutation_id=$3 AND status='RECEIVED'`,
    [mutation.businessId,mutation.clientId,mutation.clientMutationId,status,JSON.stringify(result)]);
  if(acknowledged.rowCount!==1)throw new Error("Return acknowledgement lost");
  return {clientMutationId:mutation.clientMutationId,status,serverReceivedAt,result,
    ...(status==="REJECTED"&&isErrorPayload(result)?result:{})};
}

/** New exchanges share the return, replacement sale, net settlement and receipt transaction. */
async function applyNewExchangeAndAcknowledge(pool:DatabasePool,client:DatabaseClient,mutation:ClientMutation,serverReceivedAt:string):Promise<MutationResult>{
  await client.query("SAVEPOINT new_exchange_post");
  let status:"APPLIED"|"REJECTED"="APPLIED";
  let result:unknown;
  try{
    if(!mutation.branchId)throw new ExchangeMutationError("branchId is required");
    const collision=await client.query(`SELECT 1 FROM sync_mutations WHERE business_id=$1 AND
      ((client_mutation_id=$2 AND client_id<>$3 AND mutation_type='EXCHANGE_CREATE')
        OR (client_mutation_id=$2||':return' AND mutation_type IN ('RETURN_CREATE','REFUND_CREATE'))
        OR (client_mutation_id=$2||':replacement' AND mutation_type='SALE_CREATE')) LIMIT 1`,
      [mutation.businessId,mutation.clientMutationId,mutation.clientId]);
    if(collision.rowCount)throw new ExchangeMutationError("Exchange or component identifier requires reconciliation.","EXCHANGE_DEVICE_REPLAY_CONFLICT");
    const exchange=await applyExchangeMutation(pool,{businessId:mutation.businessId,branchId:mutation.branchId,
      clientMutationId:mutation.clientMutationId,occurredAt:mutation.occurredAt},mutation.payload as ExchangeMutationPayload,client);
    if(exchange.idempotentReplay)throw new ExchangeMutationError("Existing exchange requires reconciliation.","EXCHANGE_DEVICE_REPLAY_CONFLICT");
    result=exchange;
    await client.query("RELEASE SAVEPOINT new_exchange_post");
  }catch(error){
    if(!(error instanceof ExchangeMutationError||error instanceof ReturnMutationError||error instanceof SaleMutationError||
      error instanceof ShiftSalePolicyError||error instanceof PriceRuleError||error instanceof CustomerCreditError||
      error instanceof CashbookError||error instanceof AuthError)||error.code.endsWith("_CREATE_FAILED")||error.code.endsWith("_LINE_CREATE_FAILED"))throw error;
    await client.query("ROLLBACK TO SAVEPOINT new_exchange_post");
    await client.query("RELEASE SAVEPOINT new_exchange_post");
    status="REJECTED";result={errorCode:error.code,errorMessage:error.message};
  }
  const acknowledged=await client.query(`UPDATE sync_mutations SET status=$4,result_payload=$5::jsonb,applied_at=now()
    WHERE business_id=$1 AND client_id=$2 AND client_mutation_id=$3 AND status='RECEIVED'`,
    [mutation.businessId,mutation.clientId,mutation.clientMutationId,status,JSON.stringify(result)]);
  if(acknowledged.rowCount!==1)throw new Error("Exchange acknowledgement lost");
  return {clientMutationId:mutation.clientMutationId,status,serverReceivedAt,result,
    ...(status==="REJECTED"&&isErrorPayload(result)?result:{})};
}

/** New purchases and credit payments acknowledge only inside their posting transaction. */
async function applyNewCreditPurchaseAndAcknowledge(pool:DatabasePool,client:DatabaseClient,mutation:ClientMutation,serverReceivedAt:string):Promise<MutationResult>{
  await client.query("SAVEPOINT new_credit_purchase_post");
  let status:"APPLIED"|"REJECTED"="APPLIED";
  let result:unknown;
  try{
    if(!mutation.branchId)throw new PurchaseMutationError("branchId is required");
    const context={businessId:mutation.businessId,branchId:mutation.branchId,clientMutationId:mutation.clientMutationId,occurredAt:mutation.occurredAt};
    const types=mutation.mutationType==="CUSTOMER_PAYMENT_CREATE"?["CUSTOMER_PAYMENT_CREATE"]:["PURCHASE_RECEIVE_CREATE","SUPPLIER_PAYMENT_CREATE","PURCHASE_RETURN_CREATE"];
    const collision=await client.query(`SELECT 1 FROM sync_mutations WHERE business_id=$1 AND client_mutation_id=$2
      AND (client_id<>$3 OR mutation_type<>$4) AND mutation_type=ANY($5::text[]) LIMIT 1`,
      [mutation.businessId,mutation.clientMutationId,mutation.clientId,mutation.mutationType,types]);
    if(collision.rowCount)throw new PurchaseMutationError("Financial identifier requires review of the original posting.","CREDIT_PURCHASE_REPLAY_CONFLICT");
    const posted=mutation.mutationType==="CUSTOMER_PAYMENT_CREATE"
      ? await applyCustomerPaymentMutation(pool,context,mutation.payload as CustomerPaymentMutationPayload,client)
      : mutation.mutationType==="SUPPLIER_PAYMENT_CREATE"
        ? await applySupplierPaymentMutation(pool,context,mutation.payload as SupplierPaymentPayload,client)
        : mutation.mutationType==="PURCHASE_RETURN_CREATE"
          ? await applyPurchaseReturnMutation(pool,context,mutation.payload as PurchaseReturnPayload,client)
          : await applyPurchaseReceiveMutation(pool,{...context,requireNewReceipt:true},mutation.payload as PurchaseReceiveMutationPayload,client);
    if(posted.idempotentReplay)throw new PurchaseMutationError("Existing economic posting requires reconciliation.","CREDIT_PURCHASE_REPLAY_CONFLICT");
    result=posted;
    await client.query("RELEASE SAVEPOINT new_credit_purchase_post");
  }catch(error){
    if(!(error instanceof PurchaseMutationError||error instanceof CustomerCreditError||error instanceof CashbookError||error instanceof AuthError)
      ||error.code.endsWith("_CREATE_FAILED")||error.code.endsWith("_LINE_CREATE_FAILED"))throw error;
    await client.query("ROLLBACK TO SAVEPOINT new_credit_purchase_post");
    await client.query("RELEASE SAVEPOINT new_credit_purchase_post");
    status="REJECTED";result={errorCode:error.code,errorMessage:error.message};
  }
  const acknowledged=await client.query(`UPDATE sync_mutations SET status=$4,result_payload=$5::jsonb,applied_at=now()
    WHERE business_id=$1 AND client_id=$2 AND client_mutation_id=$3 AND status='RECEIVED'`,
    [mutation.businessId,mutation.clientId,mutation.clientMutationId,status,JSON.stringify(result)]);
  if(acknowledged.rowCount!==1)throw new Error("Credit or purchase acknowledgement lost");
  return {clientMutationId:mutation.clientMutationId,status,serverReceivedAt,result,
    ...(status==="REJECTED"&&isErrorPayload(result)?result:{})};
}

async function applyNewCashbookAndAcknowledge(pool:DatabasePool,client:DatabaseClient,mutation:ClientMutation,serverReceivedAt:string):Promise<MutationResult>{
  await client.query("SAVEPOINT new_cashbook_post");
  let status:"APPLIED"|"REJECTED"="APPLIED";
  let result:unknown;
  try{
    if(!mutation.branchId)throw new CashbookError("branchId is required");
    const collision=await client.query(`SELECT 1 FROM sync_mutations WHERE business_id=$1 AND client_mutation_id=$2
      AND (client_id<>$3 OR mutation_type<>$4)
      AND mutation_type IN ('EXPENSE_CREATE','CASHBOOK_ADJUSTMENT_CREATE') LIMIT 1`,
      [mutation.businessId,mutation.clientMutationId,mutation.clientId,mutation.mutationType]);
    if(collision.rowCount)throw new CashbookError("Existing cashbook identifier requires review","CASHBOOK_REPLAY_CONFLICT");
    const posted=await applyCashbookMutation(pool,{businessId:mutation.businessId,branchId:mutation.branchId,
      clientMutationId:mutation.clientMutationId,occurredAt:mutation.occurredAt},mutation.payload as CashbookMutationPayload,
      mutation.mutationType==="CASHBOOK_ADJUSTMENT_CREATE",client);
    if(posted.idempotentReplay)throw new CashbookError("Existing cashbook posting requires reconciliation","CASHBOOK_REPLAY_CONFLICT");
    result=posted;
    await client.query("RELEASE SAVEPOINT new_cashbook_post");
  }catch(error){
    if(!(error instanceof CashbookError||error instanceof AuthError)||error.code.endsWith("_CREATE_FAILED"))throw error;
    await client.query("ROLLBACK TO SAVEPOINT new_cashbook_post");
    await client.query("RELEASE SAVEPOINT new_cashbook_post");
    status="REJECTED";result={errorCode:error.code,errorMessage:error.message};
  }
  const acknowledged=await client.query(`UPDATE sync_mutations SET status=$4,result_payload=$5::jsonb,applied_at=now()
    WHERE business_id=$1 AND client_id=$2 AND client_mutation_id=$3 AND status='RECEIVED'`,
    [mutation.businessId,mutation.clientId,mutation.clientMutationId,status,JSON.stringify(result)]);
  if(acknowledged.rowCount!==1)throw new Error("Cashbook acknowledgement lost");
  return {clientMutationId:mutation.clientMutationId,status,serverReceivedAt,result,
    ...(status==="REJECTED"&&isErrorPayload(result)?result:{})};
}

/** Stock, treasury and operating intervals share the new receipt transaction.
 * Existing RECEIVED receipts remain reconciliation-only. */
async function applyNewOperationalAndAcknowledge(pool:DatabasePool,client:DatabaseClient,mutation:ClientMutation,serverReceivedAt:string):Promise<MutationResult>{
  await client.query("SAVEPOINT new_operational_post");
  let status:"APPLIED"|"REJECTED"="APPLIED";
  let result:unknown;
  try{
    if(!mutation.branchId)throw new CashbookError("branchId is required");
    const context={businessId:mutation.businessId,branchId:mutation.branchId,clientMutationId:mutation.clientMutationId,occurredAt:mutation.occurredAt};
    const inventory=mutation.mutationType==="INVENTORY_ADJUSTMENT_CREATE";
    const types=inventory?[mutation.mutationType]:[...ATOMIC_OPERATIONS_TYPES];
    const collision=await client.query(`SELECT 1 FROM sync_mutations WHERE business_id=$1 AND client_mutation_id=$2
      AND (client_id<>$3 OR mutation_type<>$4) AND mutation_type=ANY($5::text[]) LIMIT 1`,
      [mutation.businessId,mutation.clientMutationId,mutation.clientId,mutation.mutationType,types]);
    if(collision.rowCount)throw new CashbookError("Existing operational identifier requires review","OPERATIONAL_REPLAY_CONFLICT");
    if(inventory){
      const prior=await client.query(`SELECT 1 FROM inventory_movements WHERE business_id=$1
        AND idempotency_key=ANY($2::text[]) LIMIT 1`,[mutation.businessId,
        [mutation.clientMutationId+":inventory-adjustment:source",mutation.clientMutationId+":inventory-adjustment:destination"]]);
      if(prior.rowCount)throw new InventoryAdjustmentError("Existing stock movement requires reconciliation","OPERATIONAL_REPLAY_CONFLICT");
      result=await applyInventoryAdjustmentMutation(pool,context,mutation.payload as InventoryAdjustmentMutationPayload,client);
    }else{
      const posted=mutation.mutationType.startsWith("MONEY_")
        ?await applyTreasuryMutation(pool,context,mutation.payload as TreasuryPayload,mutation.mutationType,client)
        :await applyReconciliationMutation(pool,context,mutation.payload as ReconciliationPayload,mutation.mutationType,client);
      if(posted.idempotentReplay)throw new CashbookError("Existing operational posting requires reconciliation","OPERATIONAL_REPLAY_CONFLICT");
      result=posted;
    }
    await client.query("RELEASE SAVEPOINT new_operational_post");
  }catch(error){
    if(!(error instanceof CashbookError||error instanceof InventoryAdjustmentError||error instanceof AuthError)
      ||error.code.endsWith("_CREATE_FAILED"))throw error;
    await client.query("ROLLBACK TO SAVEPOINT new_operational_post");
    await client.query("RELEASE SAVEPOINT new_operational_post");
    status="REJECTED";result={errorCode:error.code,errorMessage:error.message};
  }
  const acknowledged=await client.query(`UPDATE sync_mutations SET status=$4,result_payload=$5::jsonb,applied_at=now()
    WHERE business_id=$1 AND client_id=$2 AND client_mutation_id=$3 AND status='RECEIVED'`,
    [mutation.businessId,mutation.clientId,mutation.clientMutationId,status,JSON.stringify(result)]);
  if(acknowledged.rowCount!==1)throw new Error("Operational acknowledgement lost");
  return {clientMutationId:mutation.clientMutationId,status,serverReceivedAt,result,
    ...(status==="REJECTED"&&isErrorPayload(result)?result:{})};
}

async function applyMutation(pool: DatabasePool, mutation: ClientMutation): Promise<unknown> {
  if (CATALOG_MUTATIONS.has(mutation.mutationType)) return applyCatalogMutation(pool, mutation);
  if (CUSTOMER_MUTATIONS.has(mutation.mutationType) || SUPPLIER_MUTATIONS.has(mutation.mutationType)) {
    return applyMasterDataMutation(pool, mutation);
  }
  return applyEconomicMutation(pool, mutation);
}

async function applyMasterDataMutation(pool: DatabasePool, mutation: ClientMutation): Promise<unknown> {
  if (typeof mutation.payload !== "object" || mutation.payload === null || Array.isArray(mutation.payload)) {
    throw new MasterDataSyncError("Master-data mutation payload must be an object");
  }
  const payload = mutation.payload as Record<string, unknown>;
  const actorStaffId = requiredMasterDataString(payload.actorStaffId, "actorStaffId");
  const actorRole = requiredMasterDataRole(payload.actorRole, mutation.mutationType);
  const access: BusinessAccess = {
    membershipId: `sync:${mutation.clientId}`,
    businessId: mutation.businessId,
    role: actorRole,
    staffId: actorStaffId,
  };
  const { actorStaffId: _ignoredStaff, actorRole: _ignoredRole, ...rest } = payload;

  if (mutation.mutationType === "CUSTOMER_CREATE") {
    rejectSensitiveMasterData(rest, ["creditLimitMinor", "creditTermsDays"]);
    const customer = await createCustomer(pool, access, rest as unknown as CustomerCreateInput);
    return { customer };
  }
  if (mutation.mutationType === "CUSTOMER_UPDATE") {
    rejectSensitiveMasterData(rest, ["creditLimitMinor", "creditTermsDays", "active"]);
    const customerId = requiredMasterDataString(rest.customerId, "customerId");
    const { customerId: _ignoredCustomerId, ...input } = rest;
    const customer = await updateCustomer(pool, access, customerId, input as unknown as CustomerUpdateInput);
    return { customer };
  }
  if (mutation.mutationType === "SUPPLIER_CREATE") {
    rejectSensitiveMasterData(rest, ["paymentTermsDays"]);
    const supplier = await createSupplier(pool, access, rest as unknown as SupplierCreateInput);
    return { supplier };
  }
  if (mutation.mutationType === "SUPPLIER_UPDATE") {
    rejectSensitiveMasterData(rest, ["paymentTermsDays", "active"]);
    const supplierId = requiredMasterDataString(rest.supplierId, "supplierId");
    const { supplierId: _ignoredSupplierId, ...input } = rest;
    const supplier = await updateSupplier(pool, access, supplierId, input as unknown as SupplierUpdateInput);
    return { supplier };
  }
  throw new MasterDataSyncError(`Unsupported master-data mutationType: ${mutation.mutationType}`);
}

function rejectSensitiveMasterData(payload: Record<string, unknown>, fields: readonly string[]): void {
  if (fields.some((field) => Object.prototype.hasOwnProperty.call(payload, field))) {
    throw new MasterDataSyncError(
      "Credit, status and payment-term changes require an online server check.",
      "MASTER_DATA_SYNC_SENSITIVE_CHANGE",
      409,
    );
  }
}

function requiredMasterDataString(value: unknown, name: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new MasterDataSyncError(`${name} is required`);
  }
  return value.trim();
}

function requiredMasterDataRole(value: unknown, mutationType: string): BusinessRole {
  const roles = CUSTOMER_MUTATIONS.has(mutationType) ? CUSTOMER_WRITE_ROLES : SUPPLIER_WRITE_ROLES;
  if (typeof value !== "string" || !roles.includes(value as BusinessRole)) {
    throw new MasterDataSyncError("actorRole is invalid", "ROLE_FORBIDDEN", 403);
  }
  return value as BusinessRole;
}

async function applyCatalogMutation(pool: DatabasePool, mutation: ClientMutation): Promise<unknown> {
  if (typeof mutation.payload !== "object" || mutation.payload === null || Array.isArray(mutation.payload)) {
    throw new CatalogError("Catalog mutation payload must be an object");
  }
  const payload = mutation.payload as Record<string, unknown>;
  const actorStaffId = requiredPayloadString(payload.actorStaffId, "actorStaffId");
  const actorRole = requiredCatalogRole(payload.actorRole);
  const access: BusinessAccess = {
    membershipId: `sync:${mutation.clientId}`,
    businessId: mutation.businessId,
    role: actorRole,
    staffId: actorStaffId,
  };

  const { actorStaffId: _ignoredStaff, actorRole: _ignoredRole, ...rest } = payload;
  if (mutation.mutationType === "CATALOG_ITEM_CREATE") {
    const item = await createCatalogItem(pool, access, { ...rest, businessId: mutation.businessId } as unknown as CreateCatalogItemBody);
    return { item };
  }

  const itemId = requiredPayloadString(rest.itemId, "itemId");
  const { itemId: _ignoredItemId, ...updateRest } = rest;
  const active = mutation.mutationType === "CATALOG_ITEM_ARCHIVE"
    ? false
    : mutation.mutationType === "CATALOG_ITEM_REACTIVATE"
      ? true
      : updateRest.active;
  const item = await updateCatalogItem(pool, access, itemId, {
    ...updateRest,
    businessId: mutation.businessId,
    ...(active === undefined ? {} : { active }),
  } as unknown as UpdateCatalogItemBody);
  return { item };
}

async function applyEconomicMutation(pool: DatabasePool, mutation: ClientMutation): Promise<unknown> {
  if (!mutation.branchId) throw new SyncRequestError("branchId is required for economic mutations");
  const context = {
    businessId: mutation.businessId,
    branchId: mutation.branchId,
    clientMutationId: mutation.clientMutationId,
    occurredAt: mutation.occurredAt,
  };

  switch (mutation.mutationType) {
    case "OPERATING_DAY_OPEN_CREATE":
    case "OPERATING_DAY_CLOSE_CREATE":
    case "SHIFT_OPEN_CREATE":
    case "SHIFT_CLOSE_CREATE":
      return applyReconciliationMutation(pool,context,mutation.payload as ReconciliationPayload,mutation.mutationType);
    case "MONEY_TRANSFER_CREATE":
    case "MONEY_RECONCILIATION_CREATE":
    case "MONEY_RECONCILIATION_RESOLVE":
      return applyTreasuryMutation(pool,context,mutation.payload as TreasuryPayload,mutation.mutationType);
    case "EXPENSE_CREATE":
    case "CASHBOOK_ADJUSTMENT_CREATE":
      return applyCashbookMutation(pool,context,mutation.payload as CashbookMutationPayload,mutation.mutationType === "CASHBOOK_ADJUSTMENT_CREATE");
    case "PURCHASE_RETURN_CREATE":
      return applyPurchaseReturnMutation(pool, context, mutation.payload as PurchaseReturnPayload);
    case "PURCHASE_RECEIVE_CREATE":
      return applyPurchaseReceiveMutation(pool, context, mutation.payload as PurchaseReceiveMutationPayload);
    case "SUPPLIER_PAYMENT_CREATE":
      return applySupplierPaymentMutation(pool, context, mutation.payload as SupplierPaymentPayload);
    case "SALE_CREATE":
      return applySaleMutation(pool, context, mutation.payload as SaleMutationPayload);
    case "RETURN_CREATE":
    case "REFUND_CREATE":
      return applyReturnMutation(pool, context, mutation.payload as ReturnMutationPayload);
    case "EXCHANGE_CREATE":
      return applyExchangeMutation(pool, context, mutation.payload as ExchangeMutationPayload);
    case "CUSTOMER_PAYMENT_CREATE":
      return applyCustomerPaymentMutation(pool, context, mutation.payload as CustomerPaymentMutationPayload);
    case "INVENTORY_ADJUSTMENT_CREATE":
      return applyInventoryAdjustmentMutation(pool, context, mutation.payload as InventoryAdjustmentMutationPayload);
    default:
      throw new SyncRequestError(`Unsupported mutationType: ${mutation.mutationType}`);
  }
}

function requiredPayloadString(value: unknown, name: string): string {
  if (typeof value !== "string" || value.trim() === "") throw new CatalogError(`${name} is required`);
  return value.trim();
}

function requiredCatalogRole(value: unknown): BusinessRole {
  if (typeof value !== "string" || !CATALOG_WRITE_ROLES.includes(value as BusinessRole)) {
    throw new CatalogError("actorRole is invalid", 403, "ROLE_FORBIDDEN");
  }
  return value as BusinessRole;
}

function isLegacyPurchaseSettlementRejection(type: string, request: unknown, result: unknown): boolean {
  if (type !== "PURCHASE_RECEIVE_CREATE" || !isErrorPayload(result) ||
      result.errorCode !== "PURCHASE_INVALID" || result.errorMessage !== "Invalid settlement method" ||
      !request || typeof request !== "object" || Array.isArray(request)) return false;
  const body = (request as { payload?: unknown }).payload;
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const payload = body as Record<string, unknown>;
  const method = payload.settlementMethod;
  return typeof payload.receivedByStaffId === "string" && payload.receivedByStaffId.length > 0 &&
    payload.purchaseOrderId === undefined && payload.moneyAccountId === undefined &&
    (method === undefined || method === null || (typeof method === "string" && method.trim() === ""));
}

function isErrorPayload(value: unknown): value is { errorCode: string; errorMessage: string } {
  return typeof value === "object" && value !== null
    && typeof (value as { errorCode?: unknown }).errorCode === "string"
    && typeof (value as { errorMessage?: unknown }).errorMessage === "string";
}

function rejection(clientMutationId: string, serverReceivedAt: string, code: string, error: unknown): MutationResult {
  return {
    clientMutationId,
    status: "REJECTED",
    serverReceivedAt,
    errorCode: code,
    errorMessage: error instanceof Error ? error.message : "Unknown sync ingestion error",
  };
}

function assertMutationShape(mutation: ClientMutation): void {
  const required: Array<[string, unknown]> = [
    ["businessId", mutation.businessId], ["clientId", mutation.clientId],
    ["clientMutationId", mutation.clientMutationId], ["mutationType", mutation.mutationType],
    ["occurredAt", mutation.occurredAt],
  ];
  for (const [name, value] of required) {
    if (typeof value !== "string" || value.trim() === "") throw new SyncRequestError(`${name} is required`);
  }
  if (Number.isNaN(Date.parse(mutation.occurredAt))) throw new SyncRequestError("occurredAt must be an ISO date-time string");
}
