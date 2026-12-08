import { validPurchaseReturnTotals, type SupplierCreateInput, type SupplierUpdateInput, type PurchaseReturnTotals } from "@tradeos/contracts";
import { quantityFromUnits, quantityUnits } from "./commerce/valuation.js";
import type { FastifyInstance } from "fastify";
import { requireBusinessRole, type BusinessRole } from "./auth/authorization.js";
import { authenticateAccessToken, AuthError } from "./auth/security.js";
import { requireBranchScope } from "./auth/branch-scope.js";
import {withTransaction,type DatabasePool} from "./db.js";
import { createSupplier, deleteUnusedSupplier, loadSupplier, SUPPLIER_DELETE_ROLES, SUPPLIER_WRITE_ROLES, SupplierServiceError, updateSupplier } from "./supplier-service.js";

const READ_ROLES: readonly BusinessRole[] = [
  "OWNER", "ADMIN", "MANAGER", "CASHIER", "SALES", "INVENTORY", "ACCOUNTANT", "STAFF", "VIEWER",
];
const POS_STOCK_READ_ROLES: readonly BusinessRole[] = [...READ_ROLES, "POS_ATTENDANT"];
type SupplierCreateBody = SupplierCreateInput & { businessId: string };
type SupplierUpdateBody = SupplierUpdateInput & { businessId: string };

type SupplierRow = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  payment_terms_days: number;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
  balance_minor?: string | number;
};

function toSupplierListView(row: SupplierRow) {
  return {
    balanceMinor: Number(row.balance_minor ?? 0),
    id: row.id,
    name: row.name,
    phone: row.phone,
    email: row.email,
    address: row.address,
    paymentTermsDays: row.payment_terms_days,
    active: row.is_active,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export function registerSupplierInventoryRoutes(app: FastifyInstance, pool: DatabasePool): void {
  app.get<{ Querystring: { businessId?: string; query?: string; limit?: string } }>("/v1/suppliers", async (request, reply) => {
    reply.header("Cache-Control","private, no-store, max-age=0");
    try {
      const auth = await authenticateAccessToken(pool, request.headers.authorization);
      const businessId = required(request.query.businessId, "businessId");
      await requireBusinessRole(pool, auth, businessId, READ_ROLES);
      const query = request.query.query?.trim() ?? "";
      const result = await pool.query<SupplierRow>(
        `SELECT id,name,phone,email,address,payment_terms_days,is_active,created_at,updated_at,
           (SELECT COALESCE(SUM(balance_delta_minor),0) FROM supplier_payable_ledger l WHERE l.business_id=suppliers.business_id AND l.supplier_id=suppliers.id) AS balance_minor
         FROM suppliers
         WHERE business_id=$1 AND ($2='' OR name ILIKE $3 OR COALESCE(phone,'') ILIKE $3 OR COALESCE(email,'') ILIKE $3)
         ORDER BY is_active DESC,name,id LIMIT $4`,
        [businessId,query,`%${query}%`,clampLimit(request.query.limit)],
      );
      return {businessId, suppliers: result.rows.map(toSupplierListView) };
    } catch (error) {
      return sendError(request, reply, error);
    }
  });

  app.get<{ Params: { supplierId: string }; Querystring: { businessId?: string } }>("/v1/suppliers/:supplierId", async (request,reply) => {
    try {
      const auth = await authenticateAccessToken(pool,request.headers.authorization);
      const businessId = required(request.query.businessId,"businessId");
      await requireBusinessRole(pool,auth,businessId,READ_ROLES);
      reply.header("Cache-Control","private, no-store, max-age=0");
      return await withTransaction(pool,async tx=>{
        await tx.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
        const member=await tx.query("SELECT 1 FROM business_memberships m JOIN businesses b ON b.id=m.business_id AND b.status='ACTIVE' WHERE m.business_id=$1 AND m.user_id=$2 AND m.status='ACTIVE' AND m.role=ANY($3::text[])",[businessId,auth.userId,[...READ_ROLES]]);
        if(!member.rowCount)throw new AuthError("Business access is unavailable",403,"BUSINESS_ACCESS_DENIED");
        const supplier=await loadSupplier(tx,businessId,request.params.supplierId);
        const entries=await tx.query<{id:string;branch_id:string;currency_code:string;balance_delta_minor:string;method:string;provider_reference:string|null;source_type:string;source_id:string;actor_staff_id:string;occurred_at:Date}>(`SELECT id,branch_id,currency_code,balance_delta_minor,method,provider_reference,source_type,source_id,actor_staff_id,occurred_at FROM supplier_payable_ledger WHERE business_id=$1 AND supplier_id=$2 ORDER BY occurred_at DESC,id DESC LIMIT 200`,[businessId,supplier.id]);
        const obligations=await tx.query<{id:string;purchase_id:string;branch_id:string;currency_code:string;original_minor:string;open_minor:string;issued_at:Date;due_at:Date}>(`SELECT id,purchase_id,branch_id,currency_code,original_minor,open_minor,issued_at,due_at FROM supplier_credit_obligations WHERE business_id=$1 AND supplier_id=$2 ORDER BY (open_minor>0) DESC,due_at,issued_at,id`,[businessId,supplier.id]);
        const totals=await tx.query<{currency_code:string;balance_minor:string;ledger_count:string;open_minor:string;obligation_count:string}>(`WITH l AS (
          SELECT currency_code,SUM(balance_delta_minor)::text AS balance_minor,COUNT(*)::text AS ledger_count FROM supplier_payable_ledger WHERE business_id=$1 AND supplier_id=$2 GROUP BY currency_code
        ),o AS (
          SELECT currency_code,SUM(open_minor)::text AS open_minor,COUNT(*)::text AS obligation_count FROM supplier_credit_obligations WHERE business_id=$1 AND supplier_id=$2 GROUP BY currency_code
        ) SELECT COALESCE(l.currency_code,o.currency_code) AS currency_code,COALESCE(l.balance_minor,'0') AS balance_minor,COALESCE(l.ledger_count,'0') AS ledger_count,COALESCE(o.open_minor,'0') AS open_minor,COALESCE(o.obligation_count,'0') AS obligation_count FROM l FULL OUTER JOIN o USING(currency_code) ORDER BY 1`,[businessId,supplier.id]);
        return {businessId,supplier, currencyTotals:totals.rows.map(row=>({currencyCode:row.currency_code,balanceMinor:Number(row.balance_minor),ledgerCount:Number(row.ledger_count),openMinor:Number(row.open_minor),obligationCount:Number(row.obligation_count)})),obligations:obligations.rows.map(row=>({id:row.id,purchaseId:row.purchase_id,branchId:row.branch_id,currencyCode:row.currency_code,originalMinor:Number(row.original_minor),openMinor:Number(row.open_minor),issuedAt:row.issued_at.toISOString(),dueAt:row.due_at.toISOString()})),ledger:entries.rows.map(row=>({id:row.id,branchId:row.branch_id,currencyCode:row.currency_code,balanceDeltaMinor:Number(row.balance_delta_minor),method:row.method,providerReference:row.provider_reference,sourceType:row.source_type,sourceId:row.source_id,actorStaffId:row.actor_staff_id,occurredAt:row.occurred_at.toISOString()}))};
      });
    } catch(error) {return sendError(request,reply,error);}
  });

  app.post<{ Body: SupplierCreateBody }>("/v1/suppliers", async (request, reply) => {
    try {
      const auth = await authenticateAccessToken(pool, request.headers.authorization);
      const businessId = required(request.body.businessId, "businessId");
      const access = await requireBusinessRole(pool, auth, businessId, SUPPLIER_WRITE_ROLES);
      const { businessId: _businessId, ...input } = request.body;
      const supplier = await createSupplier(pool, access, input);
      return reply.code(201).send({ businessId,supplier });
    } catch (error) {
      return sendError(request, reply, error);
    }
  });

  app.patch<{ Params: { supplierId: string }; Body: SupplierUpdateBody }>("/v1/suppliers/:supplierId", async (request, reply) => {
    try {
      const auth = await authenticateAccessToken(pool, request.headers.authorization);
      const businessId = required(request.body.businessId, "businessId");
      const access = await requireBusinessRole(pool, auth, businessId, SUPPLIER_WRITE_ROLES);
      const { businessId: _businessId, ...input } = request.body;
      return { businessId,supplier: await updateSupplier(pool, access, request.params.supplierId, input) };
    } catch (error) {
      return sendError(request, reply, error);
    }
  });

  app.delete<{ Params: { supplierId: string }; Querystring: { businessId?: string; expectedUpdatedAt?: string } }>("/v1/suppliers/:supplierId", async (request, reply) => {
    try {
      const auth = await authenticateAccessToken(pool, request.headers.authorization);
      const businessId = required(request.query.businessId, "businessId");
      const expectedUpdatedAt = required(request.query.expectedUpdatedAt, "expectedUpdatedAt");
      const access = await requireBusinessRole(pool, auth, businessId, SUPPLIER_DELETE_ROLES);
      await deleteUnusedSupplier(pool, access, request.params.supplierId, expectedUpdatedAt);
      return reply.code(204).send();
    } catch (error) {
      return sendError(request, reply, error);
    }
  });

  app.get<{ Querystring: { businessId?: string; branchId?: string; query?: string } }>("/v1/inventory", async (request, reply) => {
    try {
      const auth = await authenticateAccessToken(pool, request.headers.authorization);
      const businessId = required(request.query.businessId,"businessId");
      const branchId = required(request.query.branchId,"branchId");
      const access = await requireBusinessRole(pool,auth,businessId,POS_STOCK_READ_ROLES);
      await requireBranchScope(pool,access,branchId);
      await assertBranch(pool,businessId,branchId);
      const query = request.query.query?.trim() ?? "";
      // POS-only stock search returns item identity and sellable availability.
      // Do not query or return costs, COGS or quarantine/damaged valuations.
      if (access.role === "POS_ATTENDANT") {
        const stock = await pool.query<{
          id:string;sku:string|null;name:string;stock_unit_code:string;
          available:string|number;
        }>(
          `
          SELECT ci.id,ci.sku,ci.name,ci.stock_unit_code,
                 COALESCE(SUM(im.quantity_delta) FILTER
                   (WHERE im.location_type='AVAILABLE'),0)-marketplace_active_stock_holds(ci.business_id,$2,ci.id,ci.stock_unit_code) AS available
          FROM catalog_items ci
          LEFT JOIN inventory_movements im ON im.business_id=ci.business_id
            AND im.item_id=ci.id AND im.branch_id=$2
          WHERE ci.business_id=$1 AND ci.is_active=true
            AND ci.kind='PRODUCT' AND ci.track_stock=true
            AND ($3='' OR ci.name ILIKE $4 OR COALESCE(ci.sku,'') ILIKE $4)
          GROUP BY ci.id,ci.sku,ci.name,ci.stock_unit_code,ci.business_id
          ORDER BY ci.name,ci.id
        `,
          [businessId,branchId,query,"%"+query+"%"],
        );
        return {
          items: stock.rows.map(row=>({
            id:row.id,sku:row.sku,name:row.name,
            stockUnitCode:row.stock_unit_code,available:Number(row.available),
          })),
        };
      }
      const result = await pool.query<{
        id: string; sku: string | null; name: string; stock_unit_code: string;
        available: string | number; quarantine: string | number; damaged: string | number; waste: string | number;
        latest_stock_unit_cost_minor: string | number | null;
        inventory_value_minor: string | number; reserved_for_pickup:string|number;
      }>(
        `SELECT ci.id,ci.sku,ci.name,ci.stock_unit_code,
                COALESCE(SUM(im.quantity_delta) FILTER (WHERE im.location_type='AVAILABLE'),0) AS available,
                COALESCE(SUM(im.quantity_delta) FILTER (WHERE im.location_type='QUARANTINE'),0) AS quarantine,
                COALESCE(SUM(im.quantity_delta) FILTER (WHERE im.location_type='DAMAGED'),0) AS damaged,
                COALESCE(SUM(im.quantity_delta) FILTER (WHERE im.location_type='WASTE'),0) AS waste,
                (SELECT v.value_minor / NULLIF(v.quantity,0) FROM inventory_valuations v
                 WHERE v.business_id=ci.business_id AND v.item_id=ci.id AND v.branch_id=$2 AND v.location_type='AVAILABLE') AS latest_stock_unit_cost_minor,
                COALESCE((SELECT SUM(value_minor) FROM inventory_valuations v WHERE v.business_id=ci.business_id AND v.item_id=ci.id AND v.branch_id=$2),0) AS inventory_value_minor,
                marketplace_active_stock_holds(ci.business_id,$2,ci.id,ci.stock_unit_code) AS reserved_for_pickup
         FROM catalog_items ci
         LEFT JOIN inventory_movements im ON im.business_id=ci.business_id AND im.item_id=ci.id AND im.branch_id=$2
         WHERE ci.business_id=$1 AND ci.is_active=true AND ci.kind='PRODUCT' AND ci.track_stock=true
           AND ($3='' OR ci.name ILIKE $4 OR COALESCE(ci.sku,'') ILIKE $4)
         GROUP BY ci.id,ci.sku,ci.name,ci.stock_unit_code,ci.business_id
         ORDER BY ci.name,ci.id`,
        [businessId,branchId,query,`%${query}%`],
      );
      return {
        items: result.rows.map((row) => ({
          id: row.id,sku: row.sku,name: row.name,stockUnitCode: row.stock_unit_code,
          available: Number(row.available),...(Number(row.reserved_for_pickup)>0?{reservedForPickup:Number(row.reserved_for_pickup),sellableAvailable:Math.max(0,Number(row.available)-Number(row.reserved_for_pickup))}:{}),quarantine: Number(row.quarantine),damaged: Number(row.damaged),waste: Number(row.waste),
          inventoryValueMinor: Number(row.inventory_value_minor),
          averageStockUnitCostMinor: row.latest_stock_unit_cost_minor === null ? null : Number(row.latest_stock_unit_cost_minor),
          latestStockUnitCostMinor: row.latest_stock_unit_cost_minor === null ? null : Math.round(Number(row.latest_stock_unit_cost_minor)),
        })),
      };
    } catch (error) {
      return sendError(request,reply,error);
    }
  });

  app.get<{ Params: { itemId: string }; Querystring: { businessId?: string; branchId?: string; limit?: string } }>("/v1/inventory/:itemId", async (request, reply) => {
    try {
      const auth = await authenticateAccessToken(pool, request.headers.authorization);
      const businessId = required(request.query.businessId, "businessId");
      const branchId = required(request.query.branchId, "branchId");
      await requireBusinessRole(pool, auth, businessId, READ_ROLES);
      await assertBranch(pool, businessId, branchId);

      const itemResult = await pool.query<{
        id: string; sku: string | null; name: string; stock_unit_code: string; is_active: boolean;
      }>(
        `SELECT id,sku,name,stock_unit_code,is_active
         FROM catalog_items
         WHERE id=$1 AND business_id=$2 AND kind='PRODUCT' AND track_stock=true`,
        [request.params.itemId, businessId],
      );
      const item = itemResult.rows[0];
      if (!item || !item.stock_unit_code) throw new SupplierError("Inventory item was not found", 404, "INVENTORY_ITEM_NOT_FOUND");

      const balanceResult = await pool.query<{
        available: string | number; quarantine: string | number; damaged: string | number; waste: string | number;
        inventory_value_minor: string | number; latest_stock_unit_cost_minor: string | number | null; reserved_for_pickup:string|number;
      }>(
        `SELECT
           COALESCE(SUM(im.quantity_delta) FILTER (WHERE im.location_type='AVAILABLE'),0) AS available,
           COALESCE(SUM(im.quantity_delta) FILTER (WHERE im.location_type='QUARANTINE'),0) AS quarantine,
           COALESCE(SUM(im.quantity_delta) FILTER (WHERE im.location_type='DAMAGED'),0) AS damaged,
           COALESCE(SUM(im.quantity_delta) FILTER (WHERE im.location_type='WASTE'),0) AS waste,
           COALESCE((SELECT SUM(v.value_minor) FROM inventory_valuations v WHERE v.business_id=$1 AND v.branch_id=$2 AND v.item_id=$3),0) AS inventory_value_minor,
           (SELECT v.value_minor / NULLIF(v.quantity,0) FROM inventory_valuations v
             WHERE v.business_id=$1 AND v.branch_id=$2 AND v.item_id=$3 AND v.location_type='AVAILABLE') AS latest_stock_unit_cost_minor,
           marketplace_active_stock_holds($1,$2,$3,$4) AS reserved_for_pickup
         FROM inventory_movements im
         WHERE im.business_id=$1 AND im.branch_id=$2 AND im.item_id=$3`,
        [businessId, branchId, item.id,item.stock_unit_code],
      );
      const balance = balanceResult.rows[0]!;

      const movementResult = await pool.query<{
        id: string; stock_unit_code: string; quantity_delta: string | number; location_type: string; reason: string;
        reference_type: string; reference_id: string; actor_staff_id: string | null; actor_name: string | null; occurred_at: Date;
      }>(
        `SELECT im.id,im.stock_unit_code,im.quantity_delta,im.location_type,im.reason,im.reference_type,im.reference_id,
                im.actor_staff_id,st.display_name AS actor_name,im.occurred_at
         FROM inventory_movements im
         LEFT JOIN staff st ON st.id=im.actor_staff_id AND st.business_id=im.business_id
         WHERE im.business_id=$1 AND im.branch_id=$2 AND im.item_id=$3
         ORDER BY im.occurred_at DESC,im.id DESC LIMIT $4`,
        [businessId, branchId, item.id, clampLimit(request.query.limit, 50)],
      );

      return {
        item: {
          id: item.id, sku: item.sku, name: item.name, stockUnitCode: item.stock_unit_code, active: item.is_active,
          available: Number(balance.available),...(Number(balance.reserved_for_pickup)>0?{reservedForPickup:Number(balance.reserved_for_pickup),sellableAvailable:Math.max(0,Number(balance.available)-Number(balance.reserved_for_pickup))}:{}), quarantine: Number(balance.quarantine), damaged: Number(balance.damaged), waste: Number(balance.waste),
          inventoryValueMinor: Number(balance.inventory_value_minor),
          averageStockUnitCostMinor: balance.latest_stock_unit_cost_minor === null ? null : Number(balance.latest_stock_unit_cost_minor),
        },
        movements: movementResult.rows.map((row) => ({
          id: row.id, stockUnitCode: row.stock_unit_code, quantityDelta: Number(row.quantity_delta), location: row.location_type,
          reason: row.reason, referenceType: row.reference_type, referenceId: row.reference_id,
          actorStaffId: row.actor_staff_id, actorName: row.actor_name, occurredAt: row.occurred_at.toISOString(),
        })),
      };
    } catch (error) {
      return sendError(request, reply, error);
    }
  });

  app.get<{ Params: { purchaseId: string }; Querystring: { businessId?: string;branchId?:string } }>("/v1/purchases/:purchaseId", async (request, reply) => {
    reply.header("Cache-Control","private, no-store, max-age=0");
    try {
      const auth = await authenticateAccessToken(pool, request.headers.authorization);
      const businessId = required(request.query.businessId, "businessId");
      await requireBusinessRole(pool, auth, businessId, READ_ROLES);
      const branchId=request.query.branchId===undefined?null:required(request.query.branchId,"branchId");
      if(branchId!==null&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(branchId))throw new SupplierError("Invalid branch reference",400,"BRANCH_INVALID");
      return await withTransaction(pool,async tx=>{
      await tx.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const membership=await tx.query("SELECT 1 FROM business_memberships m JOIN businesses b ON b.id=m.business_id AND b.status='ACTIVE' WHERE m.business_id=$1 AND m.user_id=$2 AND m.status='ACTIVE' AND m.role=ANY($3::text[])",[businessId,auth.userId,[...READ_ROLES]]);
      if(!membership.rowCount)throw new AuthError("Business access is unavailable",403,"BUSINESS_ACCESS_DENIED");
      const purchase = (await tx.query(`SELECT p.*,s.name AS supplier_name,
        receiver.display_name AS receiver_name,po.order_number AS purchase_order_number
        FROM purchases p JOIN suppliers s ON s.id=p.supplier_id AND s.business_id=p.business_id
        LEFT JOIN staff receiver ON receiver.id=p.received_by_staff_id
          AND receiver.business_id=p.business_id
        LEFT JOIN supplier_purchase_orders po ON po.id=p.purchase_order_id
          AND po.business_id=p.business_id
        WHERE p.id=$1 AND p.business_id=$2 AND ($3::uuid IS NULL OR p.branch_id=$3::uuid)`, [request.params.purchaseId,businessId,branchId])).rows[0];
      if (!purchase) throw new SupplierError("Purchase was not found",404,"PURCHASE_NOT_FOUND");
      const lines = await tx.query(`SELECT pl.*,COALESCE(r.quantity,0) AS returned_quantity,
        COALESCE(r.recovery,0) AS returned_recovery_minor FROM purchase_lines pl
        LEFT JOIN (SELECT rl.purchase_line_id,SUM(rl.purchase_quantity) AS quantity,SUM(rl.supplier_recovery_minor) AS recovery
          FROM purchase_return_lines rl JOIN purchase_return_cases rc ON rc.id=rl.return_case_id
          WHERE rc.business_id=$2 AND rc.original_purchase_id=$1 AND rc.branch_id=$3 AND rc.supplier_id=$4 AND rc.currency_code=$5 GROUP BY rl.purchase_line_id) r ON r.purchase_line_id=pl.id
        WHERE pl.purchase_id=$1 AND pl.business_id=$2 ORDER BY pl.created_at,pl.id`,[purchase.id,businessId,purchase.branch_id,purchase.supplier_id,purchase.currency_code]);
      // Window aggregates cover every posted case before the display limit, in the same snapshot as the list.
      const returns = await tx.query(`SELECT id,recovery_method,supplier_recovery_minor,inventory_value_removed_minor,purchase_price_variance_minor,occurred_at,
        COUNT(*) OVER () AS complete_count,
        SUM(supplier_recovery_minor) OVER () AS complete_recovery,
        SUM(inventory_value_removed_minor) OVER () AS complete_removed,
        SUM(purchase_price_variance_minor) OVER () AS complete_variance,
        COUNT(*) FILTER (WHERE branch_id<>$3 OR supplier_id<>$4 OR currency_code<>$5) OVER () AS invalid_scope
        FROM purchase_return_cases WHERE original_purchase_id=$1 AND business_id=$2 ORDER BY occurred_at DESC,id DESC LIMIT 25`,
        [purchase.id,businessId,purchase.branch_id,purchase.supplier_id,purchase.currency_code]);
      const r=returns.rows[0];
      const totals:PurchaseReturnTotals={purchaseId:purchase.id,businessId,branchId:purchase.branch_id,currencyCode:purchase.currency_code,
        count:Number(r?.complete_count??0),recoveryMinor:Number(r?.complete_recovery??0),inventoryRemovedMinor:Number(r?.complete_removed??0),
        varianceMinor:Number(r?.complete_variance??0),receiptMinor:Number(purchase.total_minor),
        receiptLessRecoveryMinor:Number(purchase.total_minor)-Number(r?.complete_recovery??0)};
      const returnTotals=Number(r?.invalid_scope??0)===0&&validPurchaseReturnTotals(totals,{id:purchase.id,businessId,branchId:purchase.branch_id,currencyCode:purchase.currency_code,totalMinor:Number(purchase.total_minor)})?totals:null;
      return { purchase: { id:purchase.id,businessId,branchId:purchase.branch_id,supplierId:purchase.supplier_id,supplierName:purchase.supplier_name, supplierReference:purchase.supplier_reference,
        purchaseOrderId:purchase.purchase_order_id,
        purchaseOrderNumber:purchase.purchase_order_number,
        status:purchase.status,currencyCode:purchase.currency_code,totalMinor:Number(purchase.total_minor),settlementMethod:purchase.settlement_method,receivedAt:purchase.received_at ? new Date(purchase.received_at).toISOString() : null,receiverName:purchase.receiver_name },
        lines:lines.rows.map(row=>({id:row.id,itemId:row.item_id,itemName:row.item_name_snapshot,
        purchaseOrderLineId:row.purchase_order_line_id,
        purchaseUnitCode:row.purchase_unit_code,purchaseQuantity:Number(row.purchase_quantity),stockUnitCode:row.stock_unit_code,stockQuantity:Number(row.stock_quantity),unitCostMinor:Number(row.unit_cost_minor),lineCostMinor:Number(row.line_cost_minor),returnedQuantity:Number(row.returned_quantity),remainingQuantity:quantityFromUnits(quantityUnits(Number(row.purchase_quantity))-quantityUnits(Number(row.returned_quantity))),returnedRecoveryMinor:Number(row.returned_recovery_minor)})),
        returnTotals,
        returns:returns.rows.map(row=>({id:row.id,recoveryMethod:row.recovery_method,supplierRecoveryMinor:Number(row.supplier_recovery_minor),inventoryValueRemovedMinor:Number(row.inventory_value_removed_minor),purchasePriceVarianceMinor:Number(row.purchase_price_variance_minor),occurredAt:row.occurred_at.toISOString()})) };
      });
    } catch (error) { return sendError(request,reply,error); }
  });

  app.get<{ Querystring: { businessId?: string; branchId?: string; limit?: string } }>("/v1/purchases", async (request, reply) => {
    reply.header("Cache-Control","private, no-store, max-age=0");
    try {
      const auth = await authenticateAccessToken(pool, request.headers.authorization);
      const businessId = required(request.query.businessId,"businessId");
      const branchId = required(request.query.branchId,"branchId");
      await requireBusinessRole(pool,auth,businessId,READ_ROLES);
      await assertBranch(pool,businessId,branchId);
      const result = await pool.query<{
        id: string; supplier_id: string; supplier_name: string; supplier_reference: string | null;
        total_minor: string | number; settlement_method: string; currency_code: string; received_at: Date;
        receiver_name: string | null; line_count: string | number;
        purchase_order_id: string | null; purchase_order_number: string | null;
      }>(
        `SELECT p.id,p.supplier_id,s.name AS supplier_name,p.supplier_reference,p.total_minor,
                p.settlement_method,p.currency_code,p.received_at,p.purchase_order_id,
                po.order_number AS purchase_order_number,st.display_name AS receiver_name,(SELECT COUNT(*) FROM purchase_lines pl WHERE pl.purchase_id=p.id AND pl.business_id=p.business_id) AS line_count
         FROM purchases p JOIN suppliers s ON s.id=p.supplier_id AND s.business_id=p.business_id
         LEFT JOIN staff st ON st.id=p.received_by_staff_id AND st.business_id=p.business_id
         LEFT JOIN supplier_purchase_orders po ON po.id=p.purchase_order_id AND po.business_id=p.business_id
         WHERE p.business_id=$1 AND p.branch_id=$2 AND p.status='RECEIVED'
         ORDER BY p.received_at DESC,p.id DESC LIMIT $3`,
        [businessId,branchId,clampLimit(request.query.limit,25)],
      );
      return { businessId,branchId,purchases: result.rows.map((row) => ({
        id: row.id,supplierId: row.supplier_id,supplierName: row.supplier_name,
        supplierReference: row.supplier_reference,
        purchaseOrderId:row.purchase_order_id,purchaseOrderNumber:row.purchase_order_number,
        totalMinor: Number(row.total_minor),settlementMethod: row.settlement_method,currencyCode: row.currency_code,receivedAt: row.received_at.toISOString(),
        receiverName: row.receiver_name,lineCount: Number(row.line_count),
      })) };
    } catch (error) {
      return sendError(request,reply,error);
    }
  });
}

function required(value: string | undefined,name: string): string {
  const normalized = value?.trim();
  if (!normalized) throw new SupplierError(`${name} is required`);
  return normalized;
}

function clampLimit(value: string | undefined,fallback=50): number {
  const parsed = Number(value ?? fallback);
  if (!Number.isInteger(parsed) || parsed < 1) return fallback;
  return Math.min(parsed,200);
}

async function assertBranch(pool: DatabasePool,businessId: string,branchId: string): Promise<void> {
  const result = await pool.query(`SELECT id FROM branches WHERE id=$1 AND business_id=$2 AND is_active=true`,[branchId,businessId]);
  if (result.rowCount !== 1) throw new SupplierError("Branch was not found for this business",404,"BRANCH_NOT_FOUND");
}

class SupplierError extends Error {
  constructor(message: string,readonly statusCode=400,readonly code="SUPPLIER_INVALID") { super(message); }
}

function sendError(
  request: { log: { error: (error: unknown) => void } },
  reply: { code: (status: number) => { send: (payload: unknown) => unknown } },
  error: unknown,
) {
  if (error instanceof SupplierError || error instanceof SupplierServiceError || error instanceof AuthError) {
    return reply.code(error.statusCode).send({ error: error.code,message: error.message });
  }
  request.log.error(error);
  return reply.code(500).send({ error: "SUPPLIER_INVENTORY_REQUEST_FAILED",message: "Supplier or inventory request could not be completed." });
}
