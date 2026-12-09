import { registerBusinessIntelligenceRoutes } from "./business-intelligence/routes.js";
import { registerMerchantBillingRoutes } from "./merchant-billing/routes.js";
import { registerCashForecastRoutes } from "./cash-forecast.js";
import { registerReportRoutes } from "./reports.js";
import { registerOperationsRoutes } from "./operations.js";
import { registerInventoryRecoveryRoutes } from "./operations/inventory-recoveries.js";
import { registerSalonTipRoutes } from "./operations/salon-tips.js";
import { registerSalonSettlementRoutes } from "./operations/salon-commission-settlements.js";
import { registerCustomerReservationRoutes } from "./operations/customer-stock-reservations.js";
import { registerReturnableContainerRoutes } from "./operations/returnable-containers.js";
import { registerBarTabRoutes } from "./operations/bar-tabs.js";
import { registerParkingRoutes } from "./operations/parking.js";
import { registerCustomerAdvanceRoutes } from "./operations/customer-advances.js";
import { registerSalonCommissionRoutes } from "./operations/salon-commission.js";
import { registerSalonBookingRoutes } from "./operations/salon-bookings.js";
import { registerKitchenTicketRoutes } from "./operations/kitchen-tickets.js";
import { registerShiftSalePolicyRoutes } from "./operations/shift-sale-policy-routes.js";
import { registerTreasuryRoutes } from "./treasury.js";
import { registerCashbookRoutes } from "./cashbook.js";
import { registerSupplierInventoryRoutes } from "./suppliers-inventory.js";
import Fastify from "fastify";
import type { ClientMutation, SyncPushRequest } from "@tradeos/contracts";
import { requireBusinessRole, type BusinessAccess, type BusinessRole } from "./auth/authorization.js";
import { assertPosAttendantSalePayload, PosAttendantPolicyError } from "./auth/pos-attendant-policy.js";
import { assertPosAttendantShiftPayload } from "./auth/pos-attendant-shift-policy.js";
import { requireBranchScope } from "./auth/branch-scope.js";
import { registerAuthRoutes } from "./auth/routes.js";
import { authenticateAccessToken, AuthError, type AuthContext } from "./auth/security.js";
import { registerBusinessRoutes } from "./businesses.js";
import { registerCatalogRoutes } from "./catalog.js";
import { registerCustomerRoutes } from "./customers.js";
import { CUSTOMER_WRITE_ROLES } from "./customer-service.js";
import { SUPPLIER_WRITE_ROLES } from "./supplier-service.js";
import type { DatabasePool } from "./db.js";
import { registerProgrammeRoutes } from "./programmes/routes.js";
import { registerMarketplaceRoutes } from "./marketplace/storefronts.js";
import { registerPickupRequestRoutes } from "./marketplace/pickup-requests.js";
import { registerDeliveryRosterRoutes } from "./marketplace/delivery-roster.js";
import { registerDeliveryQuoteRoutes } from "./marketplace/delivery-quotes.js";
import { registerOnboardingRoutes } from "./onboarding.js";
import { registerMediaRoutes } from "./media/routes.js";
import { registerPlatformAdminRoutes } from "./platform-admin/routes.js";
import { registerPlatformAdminBillingRoutes } from "./platform-admin/billing-routes.js";
import { registerPlatformAdminAttentionRoutes } from "./platform-admin/attention-routes.js";
import { registerPlatformAdminAutomationRoutes } from "./platform-admin/automation-routes.js";
import { registerSalesReadRoutes } from "./sales-read.js";
import { registerRefundFollowupRoutes } from "./refund-followups.js";
import { registerRefundReconciliationRoutes } from "./refund-reconciliation-preflight.js";
import { registerRefundOriginalOrderRoutes } from "./refund-original-order-observations.js";
import { registerRefundProviderEvidenceRoutes } from "./refund-provider-evidence.js";
import { registerRefundEvidenceExportRoutes } from "./refund-evidence-export.js";
import { registerCommercialDocumentRoutes } from "./commercial-documents.js";
import { registerCommercialEmailRoutes } from "./commercial-document-email.js";
import { registerPurchaseOrderRoutes } from "./purchase-orders.js";
import { registerSupplierDocumentDeliveryRoutes } from "./supplier-document-delivery.js";
import { registerSupplierInvoiceMatchRoutes } from "./supplier-invoice-matches.js";
import { registerHubtelPosRoutes } from "./commerce/hubtel-pos-routes.js";
import { registerPaymentProviderRoutes } from "./payment-providers/routes.js";
import { registerSmsProviderRoutes } from "./messaging/routes.js";
import { registerPricingRoutes } from "./commerce/pricing-routes.js";
import { registerStaffRoutes } from "./staff/routes.js";
import {registerSyncReviewRoutes} from "./sync-review.js";
import { ingestSyncBatch, SyncRequestError } from "./sync.js";

const SALE_ROLES: readonly BusinessRole[] = ["OWNER", "ADMIN", "MANAGER", "CASHIER", "POS_ATTENDANT", "SALES", "STAFF"];
const RETURN_ROLES: readonly BusinessRole[] = ["OWNER", "ADMIN", "MANAGER", "CASHIER"];
const CUSTOMER_PAYMENT_ROLES: readonly BusinessRole[] = ["OWNER", "ADMIN", "MANAGER", "CASHIER", "ACCOUNTANT"];
const PURCHASE_RECEIVE_ROLES: readonly BusinessRole[] = ["OWNER", "ADMIN", "MANAGER", "INVENTORY", "ACCOUNTANT"];
const SUPPLIER_PAYMENT_ROLES: readonly BusinessRole[] = ["OWNER", "ADMIN", "MANAGER", "ACCOUNTANT"];
const EXPENSE_ROLES: readonly BusinessRole[] = ["OWNER", "ADMIN", "MANAGER", "CASHIER", "ACCOUNTANT"];
const SHIFT_ROLES: readonly BusinessRole[] = [...EXPENSE_ROLES, "POS_ATTENDANT"];
const CASHBOOK_ADJUSTMENT_ROLES: readonly BusinessRole[] = ["OWNER", "ADMIN", "MANAGER", "ACCOUNTANT"];
const CATALOG_WRITE_ROLES: readonly BusinessRole[] = ["OWNER", "ADMIN", "MANAGER", "INVENTORY"];
const INVENTORY_ADJUSTMENT_ROLES: readonly BusinessRole[] = ["OWNER", "ADMIN", "MANAGER", "INVENTORY"];
const CATALOG_MUTATIONS = new Set(["CATALOG_ITEM_CREATE", "CATALOG_ITEM_UPDATE", "CATALOG_ITEM_ARCHIVE", "CATALOG_ITEM_REACTIVATE"]);
const MASTER_DATA_MUTATIONS = new Set(["CUSTOMER_CREATE", "CUSTOMER_UPDATE", "SUPPLIER_CREATE", "SUPPLIER_UPDATE"]);

export function buildApp(pool: DatabasePool) {
  const app = Fastify({ logger: true });
  app.addHook("onSend",async(request,reply,payload)=>{
    const path=request.url.split("?")[0]??"";
    if(path.startsWith("/v1/intelligence/")||path==="/v1/intelligence"){
      // Financial insights, task histories and authorization failures are
      // private. Apply this on every response, including error responses.
      reply.header("Cache-Control","private, no-store, max-age=0");
    }else if(path.startsWith("/api/admin/")&&!String(reply.getHeader("Cache-Control")??"").split(",").some(v=>v.trim().toLowerCase()==="no-store"))reply.header("Cache-Control","private, no-store");
    return payload;
  });

  app.get("/health", async () => {
    const result = await pool.query<{ now: Date }>("SELECT now() AS now");
    return {
      ok: true,
      service: "tradeos-api",
      databaseTime: result.rows[0]?.now.toISOString() ?? null,
    };
  });

  registerAuthRoutes(app, pool);
  registerPlatformAdminRoutes(app, pool);
  registerPlatformAdminBillingRoutes(app, pool);
  registerPlatformAdminAttentionRoutes(app, pool);
  registerPlatformAdminAutomationRoutes(app, pool);
  registerOnboardingRoutes(app, pool);
  registerProgrammeRoutes(app, pool);
  registerMarketplaceRoutes(app, pool);
  registerPickupRequestRoutes(app, pool);
  registerDeliveryRosterRoutes(app, pool);
  registerDeliveryQuoteRoutes(app, pool);
  registerBusinessRoutes(app, pool);
  registerMediaRoutes(app, pool);
  registerCatalogRoutes(app, pool);
  registerCustomerRoutes(app, pool);
  registerSalesReadRoutes(app, pool);
  registerRefundFollowupRoutes(app, pool);
  registerRefundReconciliationRoutes(app, pool);
  registerRefundOriginalOrderRoutes(app, pool);
  registerRefundProviderEvidenceRoutes(app, pool);
  registerRefundEvidenceExportRoutes(app, pool);
  registerCommercialDocumentRoutes(app, pool);
  registerCommercialEmailRoutes(app, pool);
  registerPurchaseOrderRoutes(app, pool);
  registerSupplierDocumentDeliveryRoutes(app, pool);
  registerSupplierInvoiceMatchRoutes(app, pool);
  registerHubtelPosRoutes(app, pool);
  registerPaymentProviderRoutes(app, pool);
  registerSmsProviderRoutes(app, pool);
  registerPricingRoutes(app, pool);
  registerStaffRoutes(app, pool);
  registerSupplierInventoryRoutes(app, pool);
  registerCashbookRoutes(app, pool);
  registerOperationsRoutes(app,pool);
  registerKitchenTicketRoutes(app,pool);
  registerSalonBookingRoutes(app,pool);
  registerSalonCommissionRoutes(app,pool);
  registerCustomerAdvanceRoutes(app,pool);
  registerParkingRoutes(app,pool);
  registerBarTabRoutes(app,pool);
  registerReturnableContainerRoutes(app,pool);
  registerCustomerReservationRoutes(app,pool);
  registerSalonSettlementRoutes(app,pool);
  registerSalonTipRoutes(app,pool);
  registerInventoryRecoveryRoutes(app,pool);
  registerShiftSalePolicyRoutes(app,pool);
  registerTreasuryRoutes(app,pool);
  registerReportRoutes(app,pool);
  registerCashForecastRoutes(app,pool);
  registerBusinessIntelligenceRoutes(app, pool);
  registerMerchantBillingRoutes(app, pool);

  registerSyncReviewRoutes(app,pool);
  app.post<{ Body: SyncPushRequest }>("/v1/sync", async (request, reply) => {
    try {
      const auth = await authenticateAccessToken(pool, request.headers.authorization);
      const authorized = await authorizeAndEnrichSyncBatch(pool, auth, request.body);
      return await ingestSyncBatch(pool, authorized);
    } catch (error) {
      if (error instanceof PosAttendantPolicyError) {
        return reply.code(error.statusCode).send({ error: error.code, message: error.message });
      }
      if (error instanceof AuthError) {
        return reply.code(error.statusCode).send({ error: error.code, message: error.message });
      }
      if (error instanceof SyncRequestError) {
        return reply.code(error.statusCode).send({
          error: "INVALID_SYNC_REQUEST",
          message: error.message,
        });
      }
      request.log.error(error);
      return reply.code(500).send({
        error: "SYNC_FAILED",
        message: "The sync batch could not be processed.",
      });
    }
  });

  return app;
}

async function authorizeAndEnrichSyncBatch(
  pool: DatabasePool,
  auth: AuthContext,
  body: SyncPushRequest,
): Promise<SyncPushRequest> {
  if (!Array.isArray(body?.mutations)) throw new SyncRequestError("mutations must be an array");

  const accessCache = new Map<string, BusinessAccess>();
  const mutations: ClientMutation[] = [];

  for (const mutation of body.mutations) {
    const normalizedMutation: ClientMutation = mutation.clientId === auth.deviceKey
      ? mutation
      : { ...mutation, clientId: auth.deviceKey };

    const roles = rolesForMutation(normalizedMutation);
    const authorizationKey = `${mutation.businessId}:${roles.join(",")}`;
    let access = accessCache.get(authorizationKey);
    if (!access) {
      access = await requireBusinessRole(pool, auth, mutation.businessId, roles);
      accessCache.set(authorizationKey, access);
    }
    // This test must run on the authenticated database role, not a role string
    // supplied by an offline client or included inside the payload.
    if (access.role === "POS_ATTENDANT") {
      await requireBranchScope(pool,access,normalizedMutation.branchId);
      if (normalizedMutation.mutationType === "SALE_CREATE") {
        assertPosAttendantSalePayload(normalizedMutation.payload);
      } else if (normalizedMutation.mutationType === "SHIFT_OPEN_CREATE" ||
        normalizedMutation.mutationType === "SHIFT_CLOSE_CREATE") {
        assertPosAttendantShiftPayload(normalizedMutation.mutationType,normalizedMutation.payload);
      } else {
        throw new AuthError("POS-only staff cannot perform this action", 403, "ROLE_FORBIDDEN");
      }
    }
    if (!access.staffId) {
      throw new AuthError(
        "Your business membership is not linked to an active staff actor",
        403,
        "STAFF_ACTOR_REQUIRED",
      );
    }

    mutations.push({
      ...normalizedMutation,
      payload: authoritativeActorPayload(normalizedMutation, access),
    });
  }

  return { ...body, mutations };
}

function authoritativeActorPayload(mutation: ClientMutation, access: BusinessAccess): unknown {
  if (typeof mutation.payload !== "object" || mutation.payload === null || Array.isArray(mutation.payload)) {
    return mutation.payload;
  }
  const payload = mutation.payload as Record<string, unknown>;

  if (CATALOG_MUTATIONS.has(mutation.mutationType) || MASTER_DATA_MUTATIONS.has(mutation.mutationType)) {
    const { actorStaffId: _ignoredStaff, actorRole: _ignoredRole, ...rest } = payload;
    return { ...rest, actorStaffId: access.staffId, actorRole: access.role };
  }

  if (["EXPENSE_CREATE","CASHBOOK_ADJUSTMENT_CREATE","OPERATING_DAY_OPEN_CREATE","OPERATING_DAY_CLOSE_CREATE","SHIFT_OPEN_CREATE","SHIFT_CLOSE_CREATE","MONEY_TRANSFER_CREATE","MONEY_RECONCILIATION_CREATE","MONEY_RECONCILIATION_RESOLVE"].includes(mutation.mutationType)) {
    const { actorStaffId: _ignored, ...rest } = payload;
    return {...rest,actorStaffId:access.staffId,actorRole:access.role};
  }
  if (mutation.mutationType === "INVENTORY_ADJUSTMENT_CREATE") {
    const { actorStaffId: _ignored, ...rest } = payload;
    return { ...rest, actorStaffId: access.staffId };
  }
  if (mutation.mutationType === "SALE_CREATE") {
    const { cashierStaffId: _ignored, cashierMembershipId: _ignoredMember,
      ...rest } = payload;
    return { ...rest, cashierStaffId: access.staffId,
      cashierMembershipId: access.membershipId };
  }

  if (mutation.mutationType === "EXCHANGE_CREATE") {
    const { initiatedByStaffId: _ignoredInitiator, actorStaffId: _legacyIgnored, ...rest } = payload;
    return { ...rest, initiatedByStaffId: access.staffId };
  }

  if (mutation.mutationType === "RETURN_CREATE" || mutation.mutationType === "REFUND_CREATE") {
    const { initiatedByStaffId: _ignoredInitiator, approvedByStaffId: _ignoredApprover, ...rest } = payload;
    return {
      ...rest,
      initiatedByStaffId: access.staffId,
      ...(["OWNER", "ADMIN", "MANAGER"].includes(access.role) ? { approvedByStaffId: access.staffId } : {}),
    };
  }

  if (["CUSTOMER_PAYMENT_CREATE", "PURCHASE_RECEIVE_CREATE"].includes(mutation.mutationType)) {
    const { receivedByStaffId: _ignored, ...rest } = payload;
    return { ...rest, receivedByStaffId: access.staffId };
  }

  if (mutation.mutationType === "PURCHASE_RETURN_CREATE") {
    const { returnedByStaffId: _ignored, ...rest } = payload;
    return { ...rest, returnedByStaffId: access.staffId };
  }

  if (mutation.mutationType === "SUPPLIER_PAYMENT_CREATE") {
    const { paidByStaffId: _ignored, receivedByStaffId: _legacyIgnored, ...rest } = payload;
    return { ...rest, paidByStaffId: access.staffId };
  }

  return payload;
}

function rolesForMutation(mutation: ClientMutation): readonly BusinessRole[] {
  switch (mutation.mutationType) {
    case "CATALOG_ITEM_CREATE":
    case "CATALOG_ITEM_UPDATE":
    case "CATALOG_ITEM_ARCHIVE":
    case "CATALOG_ITEM_REACTIVATE": return CATALOG_WRITE_ROLES;
    case "CUSTOMER_CREATE":
    case "CUSTOMER_UPDATE": return CUSTOMER_WRITE_ROLES;
    case "SUPPLIER_CREATE":
    case "SUPPLIER_UPDATE": return SUPPLIER_WRITE_ROLES;
    case "OPERATING_DAY_OPEN_CREATE":
    case "OPERATING_DAY_CLOSE_CREATE": return CASHBOOK_ADJUSTMENT_ROLES;
    case "SHIFT_OPEN_CREATE":
    case "SHIFT_CLOSE_CREATE": return SHIFT_ROLES;
    case "MONEY_RECONCILIATION_CREATE":
    case "EXPENSE_CREATE": return EXPENSE_ROLES;
    case "MONEY_TRANSFER_CREATE":
    case "MONEY_RECONCILIATION_RESOLVE": return CASHBOOK_ADJUSTMENT_ROLES;
    case "CASHBOOK_ADJUSTMENT_CREATE": return CASHBOOK_ADJUSTMENT_ROLES;
    case "INVENTORY_ADJUSTMENT_CREATE": return INVENTORY_ADJUSTMENT_ROLES;
    case "SALE_CREATE":
      return SALE_ROLES;
    case "RETURN_CREATE":
    case "REFUND_CREATE":
    case "EXCHANGE_CREATE":
      return RETURN_ROLES;
    case "PURCHASE_RETURN_CREATE":
    case "PURCHASE_RECEIVE_CREATE":
      return PURCHASE_RECEIVE_ROLES;
    case "SUPPLIER_PAYMENT_CREATE":
      return SUPPLIER_PAYMENT_ROLES;
    case "CUSTOMER_PAYMENT_CREATE":
      return CUSTOMER_PAYMENT_ROLES;
    default:
      throw new SyncRequestError(`Unsupported mutationType: ${mutation.mutationType}`);
  }
}
