import {parsePosElectronicReadiness,parsePosHostedCheckout,collectiblePosSale,type PosElectronicReadiness} from "./desktop-electronic-payment.js";
import {parseSupplierDirectory,parseSupplierDetail,parseSupplierSaved,canManageSupplierContact,canManageSupplierTerms,type SupplierContactInput,type SupplierContact,type SupplierDetail} from "./supplier-directory.js";
import {parsePurchaseCatalog,verifySavedPurchaseDraft,canDraftPurchaseOrders,canControlPurchaseOrders,reviewedPurchaseStatus,type PurchaseCatalogItem,type PurchaseDraftInput} from "./purchase-order-drafts.js";
import {parsePurchaseReceipts,parsePurchaseReceipt,type ReceiptScope,type PurchaseReceiptRow,type PurchaseReceiptDetail} from "./purchase-receipts.js";
import {parsePurchaseOrders,parsePurchaseOrder,type OrderSummary,type PurchaseOrder} from "./purchase-order-directory.js";
import {parseDocumentDirectory,parseCommercialDocument,uuid,type DocumentScope,type CommercialDocument,type DocumentSummary} from "./commercial-documents.js";
import {parseDeviceReceiptEvidence,type DeviceReceiptEvidenceResponse} from "@tradeos/contracts";
import {NativeSessionFence} from "@tradeos/client-core/session-fence";
/**
 * Real TradeOS API client for the desktop application.
 *
 * This module REPLACES the old `api.ts`, which silently returned sample data
 * when no session was present. The production desktop must NEVER silently
 * convert to a populated sample business on auth/connectivity failure. This
 * client throws on every error path so the UI can render truthful states
 * ("sign in required", "API unavailable", "permission denied", etc.).
 *
 * Architecture:
 *   - Session tokens are held by `SessionStore` (see session-store.ts) and
 *     read on every authorized request.
 *   - On HTTP 401 the client attempts a single token refresh; if the refresh
 *     also fails with 401 it throws `SessionExpiredError` so the runtime can
 *     route the user back to sign-in.
 *   - All canonical sync types come from `@tradeos/contracts` /
 *     `@tradeos/client-core/sync-runtime`. No local duplicates.
 *
 * The base URL is configurable (defaults to the local API used in dev) so the
 * same binary can talk to a LAN API, staging, or production.
 */

import type {
  SyncPushRequest,
  SyncResponse,
} from "@tradeos/client-core/sync-runtime";
import type {FinancialSummaryReport,CreditAgingReport,CashForecastResponse} from "@tradeos/contracts";
import type {CustomerActor,CustomerContact,CustomerRecord,CustomerDetail} from "./customer-directory.js";
import type { SessionStore, SessionTokens } from "./session-store.js";

// ---------------------------------------------------------------------------
// Public types — mirror the TradeOS API response shapes. These are API DTOs,
// not UI view models; the desktop-runtime maps them into view models.
// ---------------------------------------------------------------------------

export interface DesktopUser {
  id: string;
  displayName: string;
  email: string | null;
  phoneE164: string | null;
}

export interface DesktopMembership {
  id: string;
  businessId: string;
  businessName: string;
  businessType: string;
  businessStatus: string;
  role: string;
  staffId: string | null;
}

export interface DesktopMe {
  user: DesktopUser;
  client: { platform: string; deviceKey: string; appVersion: string };
  memberships: DesktopMembership[];
}

export interface DesktopBusinessContext {
  business: {
    id: string;
    name: string;
    businessType: string;
    countryCode: string;
    currencyCode: string;
    timezone: string;
    status: string;
  };
  membership: { role: string; staffId: string | null };
  branches: Array<{
    id: string;
    name: string;
    code: string;
    timezone: string;
    active: boolean;
  }>;
}

export interface DesktopCatalogUnit {
  code: string;
  label: string;
  canPurchase: boolean;
  canSell: boolean;
  canStock: boolean;
  defaultSalePriceMinor: number | null;
}

export interface DesktopCatalogItem {
  id: string;
  businessId: string;
  sku: string | null;
  name: string;
  kind: "PRODUCT" | "SERVICE" | "PREPARED_PRODUCT";
  stockUnitCode: string | null;
  trackStock: boolean;
  taxCategory: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  units: DesktopCatalogUnit[];
  conversions: Array<{ fromUnitCode: string; toUnitCode: string; factor: number }>;
}

export interface DesktopCatalogResponse {
  items: DesktopCatalogItem[];
}

export interface DesktopInventoryItem {
  id: string;
  sku: string | null;
  name: string;
  stockUnitCode: string;
  available: number;
  reservedForPickup?:number;
  sellableAvailable?:number;
  quarantine: number;
  damaged: number;
  waste: number;
  inventoryValueMinor: number;
  averageStockUnitCostMinor: number | null;
  latestStockUnitCostMinor: number | null;
}

export interface DesktopInventoryResponse {
  items: DesktopInventoryItem[];
}

export interface DesktopCustomer {
  id: string;
  name: string;
  phone: string | null;
  balanceMinor: number;
  lifetimeValueMinor: number;
  active: boolean;
  lastSeen: string | null;
}

export interface DesktopCustomerListResponse {
  items: DesktopCustomer[];
}

export interface DesktopSaleLine {
  name: string;
  unitLabel: string;
  quantity: number;
  unitPriceMinor: number;
  totalMinor: number;
}

export interface DesktopSale {
  id: string;
  receiptNo: string;
  customerName: string;
  cashierName: string;
  occurredAt: string;
  totalMinor: number;
  method: string;
  status: string;
  lines: DesktopSaleLine[];
}

export interface DesktopSaleListResponse {
  items: DesktopSale[];
}
export type PostedSaleSummary={
 id:string;status:string;currencyCode:string;totalMinor:number;
 refundTotalMinor:number;refundSettledMinor:number;refundPendingMinor:number;refundFailedMinor:number;
 createdAt:string;completedAt:string|null;customer:{name:string|null;phone:string|null}|null;cashierName:string|null;
 payments:Array<{method:string;amountMinor:number;status:string}>;
};
export type PostedSaleDetail={
 id:string;businessId:string;branchId:string;status:string;currencyCode:string;totalMinor:number;
 createdAt:string;completedAt:string|null;customer:{id:string;name:string|null;phone:string|null}|null;cashierName:string|null;
 lines:Array<{id:string;itemName:string;quantity:number;saleUnitCode:string;unitNetMinor:number;lineTotalMinor:number;quantityReturned:number}>;
 payments:Array<{id:string;method:string;amountMinor:number;status:string;refundedMinor:number}>;
};

export interface DesktopDashboardKpis {
  todaySalesMinor: number;
  cashPositionMinor: number;
  outstandingCreditMinor: number;
  stockWarnings: number;
}

export interface DesktopReportSummary {
  sales: { revenueMinor: number; txns: number; avgMinor: number };
  profitability: { grossProfitMinor: number; marginPct: number; bestDay: string };
  inventory: { stockValueMinor: number; skus: number; lowStock: number; outOfStock: number };
  cashflow: { inTodayMinor: number; outTodayMinor: number; netTodayMinor: number };
}

export interface DesktopActivityItem {
  id: string;
  kind: "sale" | "expense" | "stock" | "customer" | "return";
  title: string;
  meta: string;
  amountMinor?: number;
  tone?: "positive" | "negative" | "neutral";
  at: string;
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

type ApiErrorPayload = { error?: string; message?: string };

export class DesktopApiError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
    readonly code: string,
  ) {
    super(message);
    this.name = "DesktopApiError";
  }
}

/**
 * Thrown when the API returns 401 (and a refresh attempt also fails). The
 * desktop runtime catches this and routes the user back to sign-in.
 */
export class SessionExpiredError extends DesktopApiError {
  constructor(message = "Your TradeOS session has expired. Please sign in again.") {
    super(message, 401, "SESSION_EXPIRED");
    this.name = "SessionExpiredError";
  }
}

/** Thrown when no session tokens are available at all (user never signed in). */
export class NoSessionError extends DesktopApiError {
  constructor(message = "Sign in required to access TradeOS data.") {
    super(message, 401, "NO_SESSION");
    this.name = "NoSessionError";
  }
}

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

export interface DesktopApiClientOptions {
  baseUrl: string;
  sessionStore: SessionStore;
  fetchImpl?: typeof fetch;
  platform: "WINDOWS" | "MACOS";
  appVersion: string;
  /** Required for real login; the factory supplies the durable installation key. */
  deviceKey?:string;
  /** Async token getter — used by the sync transport. Defaults to the session store. */
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

const API_BASE_KEY = "tradeos.desktop.apiBaseUrl";

/**
 * Development API base URL. Used ONLY when Vite indicates a development build
 * (import.meta.env.DEV === true). Localhost is acceptable in dev for a local
 * API server; never used in a packaged production build.
 */
const DEV_API_BASE = "http://127.0.0.1:8080";

/**
 * Resolve the API base URL with the correct precedence:
 *
 *   1. Explicit user/admin override (persisted in localStorage via Settings)
 *      — validated as HTTPS before use.
 *   2. Build-time environment configuration (VITE_TRADEOS_API_BASE_URL)
 *      — mandatory for production packaging; validated as HTTPS.
 *   3. Development default: localhost (only when import.meta.env.DEV === true)
 *
 * In a packaged production build (not DEV), if VITE_TRADEOS_API_BASE_URL is
 * not set, this function THROWS — the build must not ship without a correct
 * production API URL. Never falls back to localhost in production.
 *
 * Validates that the URL is well-formed and uses HTTPS (in production).
 */
export function getConfiguredApiBaseUrl(): string {
  // 1. Explicit user override (Settings screen)
  if (typeof localStorage !== "undefined") {
    const override = localStorage.getItem(API_BASE_KEY);
    if (override) {
      const validated = validateApiBaseUrl(override, /* allowHttp */ false);
      if (validated) return validated;
      // If the override is invalid, fall through to env/default rather than
      // silently using it. The Settings screen should validate before saving.
    }
  }

  // 2. Build-time env configuration
  const envUrl = import.meta.env.VITE_TRADEOS_API_BASE_URL;
  if (typeof envUrl === "string" && envUrl.length > 0) {
    const validated = validateApiBaseUrl(envUrl, /* allowHttp */ false);
    if (validated) return validated;
    // If env URL is set but invalid, throw — do not fall back to localhost.
    throw new Error(
      `VITE_TRADEOS_API_BASE_URL is set but invalid: "${envUrl}". Must be a valid HTTPS URL.`,
    );
  }

  // 3. Development default
  const isDev = import.meta.env.DEV === true;
  if (isDev) {
    // Dev mode: localhost is acceptable for a local API server.
    return DEV_API_BASE;
  }

  // 4. Packaged production with NO VITE_TRADEOS_API_BASE_URL — FAIL.
  // Never fall back to localhost. The build must ship with a correct URL.
  throw new Error(
    "VITE_TRADEOS_API_BASE_URL is required for a packaged production build. " +
      "Set it at build time to the production TradeOS API HTTPS URL. " +
      "Never ship a production build without it.",
  );
}

/**
 * Validate an API base URL.
 *
 * - Must be a valid URL (parseable by the URL constructor).
 * - In production (allowHttp=false): must use HTTPS. Rejects HTTP and
 *   non-HTTP schemes.
 * - In dev (allowHttp=true): allows HTTP for localhost development.
 * - Rejects obviously malformed URLs (empty, no host, wrong scheme).
 *
 * Returns the validated URL string, or null if invalid.
 */
export function validateApiBaseUrl(url: string, allowHttp: boolean): string | null {
  const trimmed = url.trim();
  if (trimmed.length === 0) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:") return parsed.origin + (parsed.pathname.replace(/\/$/, ""));
    if (parsed.protocol === "http:" && allowHttp) {
      // Allow HTTP only in explicit dev mode and only for localhost/127.0.0.1
      const isLocalhost = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
      if (isLocalhost) return parsed.origin + (parsed.pathname.replace(/\/$/, ""));
      return null; // HTTP for non-localhost is never allowed
    }
    return null;
  } catch {
    return null;
  }
}

/** Persist a new API base URL (Settings screen). Validates before saving. */
export function setApiBaseUrl(url: string): void {
  if (typeof localStorage === "undefined") return;
  const validated = validateApiBaseUrl(url, /* allowHttp */ false);
  if (!validated) {
    throw new Error("Invalid API URL: must be a valid HTTPS URL (or localhost in dev mode).");
  }
  localStorage.setItem(API_BASE_KEY, validated);
}

/** Clear the persisted API base URL override (revert to env/default). */
export function clearApiBaseUrlOverride(): void {
  if (typeof localStorage === "undefined") return;
  localStorage.removeItem(API_BASE_KEY);
}

export class DesktopApiClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly sessionFence:NativeSessionFence<SessionTokens>;

  constructor(private readonly options: DesktopApiClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/$/, "");
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sessionFence=new NativeSessionFence({load:()=>this.options.sessionStore.getTokens(),save:tokens=>this.options.sessionStore.setTokens(tokens),clear:()=>this.options.sessionStore.clearTokens()},()=>new SessionExpiredError(),()=>new NoSessionError());
  }

  // -- Auth lifecycle ------------------------------------------------------

  async login(identifier: string, password: string): Promise<DesktopUser> {
    const deviceKey=this.options.deviceKey;
    if(!deviceKey||deviceKey.trim()!==deviceKey||!deviceKey.trim())throw new DesktopApiError("Desktop installation identity is unavailable.",400,"DEVICE_REQUIRED");
    return this.sessionFence.transition(async()=>{
    await this.options.sessionStore.clearTokens();
    const response = await this.fetchImpl(`${this.baseUrl}/v1/auth/login`, {
      method: "POST",redirect:"error",cache:"no-store",credentials:"omit",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        identifier: identifier.trim(),
        password,
        platform: this.options.platform,
        deviceKey,
        appVersion: this.options.appVersion,
      }),
    });
    const payload = await readJson<{ user?: DesktopUser; session?: SessionTokens } & ApiErrorPayload>(response);
    if (!response.ok) throw apiError(response.status, payload);
    if (!payload.user || !isSessionTokens(payload.session)) {
      throw new DesktopApiError(
        "Authentication service returned an invalid session.",
        502,
        "INVALID_AUTH_RESPONSE",
      );
    }
    await this.options.sessionStore.setTokens(payload.session);
    return {value:payload.user,activate:true};
    });
  }

  async logout(): Promise<void> {
    return this.sessionFence.transition(async()=>{
    const session = await this.options.sessionStore.getTokens();
    try {
      if (session) {
        await this.fetchImpl(`${this.baseUrl}/v1/auth/logout`, {
          method: "POST",redirect:"error",cache:"no-store",credentials:"omit",
          headers: { authorization: `Bearer ${session.accessToken}` },
        });
      }
    } catch {
      // Local sign-out is authoritative for this device even when the network is down.
    } finally {
      await this.options.sessionStore.clearTokens();
    }
    return {value:undefined,activate:false};
    });
  }

  // -- Tenant data --------------------------------------------------------

  async getMe(): Promise<DesktopMe> {
    const me=await this.authorizedJson<DesktopMe>("/v1/me", {method:"GET"});
    if(this.options.deviceKey&&(me.client?.deviceKey!==this.options.deviceKey||me.client.platform!==this.options.platform))throw new SessionExpiredError("This session belongs to another installation or platform. Sign in again.");
    return me;
  }

  getBusinessContext(businessId: string): Promise<DesktopBusinessContext> {
    return this.authorizedJson<DesktopBusinessContext>(
      `/v1/businesses/${encodeURIComponent(businessId)}/context`,
      { method: "GET" },
    );
  }

  /** Read identity and the requested business context under one unchanged session. */
  async getWorkspaceOptions(expectedUserId:string,businessId:string):Promise<{me:DesktopMe;context:DesktopBusinessContext}>{
    const snapshot=await this.sessionFence.capture(),session=snapshot.tokens;
    const unchanged=()=>this.sessionFence.assert(snapshot);
    const identity=await this.fetchAuthorized("/v1/me",{method:"GET",cache:"no-store",redirect:"error"},session.accessToken);
    if(!identity.ok)throw new SessionExpiredError();
    const me=await readJson<DesktopMe>(identity);
    if(me.user?.id!==expectedUserId||!Array.isArray(me.memberships))throw new SessionExpiredError();
    if(this.options.deviceKey&&(me.client?.deviceKey!==this.options.deviceKey||me.client.platform!==this.options.platform))throw new SessionExpiredError("This session belongs to another installation or platform. Sign in again.");
    const membership=me.memberships.find(m=>m.businessId===businessId&&m.businessStatus==="ACTIVE");
    if(!membership)throw Error("The requested business is not available to this operator.");
    await unchanged();
    const response=await this.fetchAuthorized("/v1/businesses/"+encodeURIComponent(businessId)+"/context",{method:"GET",cache:"no-store",redirect:"error"},session.accessToken);
    if(response.status===401)throw new SessionExpiredError();
    const context=await readJson<DesktopBusinessContext&ApiErrorPayload>(response);
    await unchanged();
    if(!response.ok)throw apiError(response.status,context);
    if(context.business?.id!==businessId||context.business.status!=="ACTIVE"||context.membership?.role!==membership.role||context.membership.staffId!==membership.staffId||!Array.isArray(context.branches))throw Error("Workspace authorization could not be verified.");
    return {me,context};
  }

  getCatalog(businessId: string): Promise<DesktopCatalogResponse> {
    const query = new URLSearchParams({ businessId });
    return this.authorizedJson<DesktopCatalogResponse>(`/v1/catalog/items?${query.toString()}`, {
      method: "GET",
    });
  }

  getInventory(
    businessId: string,
    branchId: string,
    search = "",
  ): Promise<DesktopInventoryResponse> {
    const query = new URLSearchParams({ businessId, branchId });
    const normalized = search.trim();
    if (normalized) query.set("query", normalized);
    return this.authorizedJson<DesktopInventoryResponse>(`/v1/inventory?${query.toString()}`, {
      method: "GET",
    });
  }

  getCustomerDirectory(actor:CustomerActor,search:string):Promise<{customers:CustomerRecord[]}>{
    const query=new URLSearchParams({businessId:actor.businessId,limit:"200"});
    if(search.trim())query.set("query",search.trim().slice(0,160));
    return this.scopedCustomerJson(actor,"/v1/customers?"+query,{method:"GET"});
  }
  getCustomerDetails(actor:CustomerActor,id:string):Promise<CustomerDetail>{
    return this.scopedCustomerJson(actor,"/v1/customers/"+encodeURIComponent(id)+"?"+new URLSearchParams({businessId:actor.businessId,limit:"100"}),{method:"GET"});
  }
  createCustomerContact(actor:CustomerActor,contact:CustomerContact):Promise<{customer:CustomerRecord}>{
    return this.scopedCustomerJson(actor,"/v1/customers",{method:"POST",body:JSON.stringify({businessId:actor.businessId,...contact})});
  }
  updateCustomerContact(actor:CustomerActor,id:string,contact:CustomerContact,expectedUpdatedAt:string):Promise<{customer:CustomerRecord}>{
    return this.scopedCustomerJson(actor,"/v1/customers/"+encodeURIComponent(id),{method:"PATCH",body:JSON.stringify({businessId:actor.businessId,...contact,expectedUpdatedAt})});
  }
  updateCustomerCredit(actor:CustomerActor,id:string,input:{creditLimitMinor:number|null;creditTermsDays:number;expectedUpdatedAt:string}):Promise<{customer:CustomerRecord}>{
    return this.scopedCustomerJson(actor,"/v1/customers/"+encodeURIComponent(id),{method:"PATCH",body:JSON.stringify({businessId:actor.businessId,creditLimitMinor:input.creditLimitMinor,creditTermsDays:input.creditTermsDays,expectedUpdatedAt:input.expectedUpdatedAt})});
  }
  getReceivingAccounts(actor:CustomerActor,branchId:string):Promise<unknown>{
    return this.scopedCustomerJson(actor,"/v1/money-accounts?"+new URLSearchParams({businessId:actor.businessId,branchId}),{method:"GET"});
  }
  async saveSupplierContact(actor:CustomerActor,input:SupplierContactInput,revision?:{id:string;expectedUpdatedAt:string}):Promise<SupplierContact>{
    if(!canManageSupplierContact(actor.role)||(input.paymentTermsDays!==undefined&&!canManageSupplierTerms(actor.role))||(revision&&!uuid(revision.id)))throw Error("Supplier editing is not authorized.");
    const raw=await this.scopedCustomerJson<unknown>(actor,"/v1/suppliers"+(revision?"/"+encodeURIComponent(revision.id):""),{method:revision?"PATCH":"POST",body:JSON.stringify({businessId:actor.businessId,...input,...(revision?{expectedUpdatedAt:revision.expectedUpdatedAt}:{})})});
    return parseSupplierSaved(raw,actor.businessId,input,revision?.id);
  }
  async getSupplierDirectory(actor:CustomerActor):Promise<SupplierContact[]>{
    return parseSupplierDirectory(await this.scopedCustomerJson<unknown>(actor,"/v1/suppliers?"+new URLSearchParams({businessId:actor.businessId,limit:"200"}),{method:"GET"}),actor.businessId);
  }
  async getSupplierDetail(actor:CustomerActor,id:string):Promise<SupplierDetail>{
    if(!uuid(id))throw Error("Invalid supplier reference.");
    return parseSupplierDetail(await this.scopedCustomerJson<unknown>(actor,"/v1/suppliers/"+encodeURIComponent(id)+"?"+new URLSearchParams({businessId:actor.businessId}),{method:"GET"}),actor.businessId,id);
  }
  async getPurchaseReceipts(actor:CustomerActor,scope:ReceiptScope):Promise<PurchaseReceiptRow[]>{
    if(actor.businessId!==scope.businessId||!uuid(scope.branchId))throw Error("Invalid purchase receipt scope.");
    return parsePurchaseReceipts(await this.scopedCustomerJson<unknown>(actor,"/v1/purchases?"+new URLSearchParams({...scope,limit:"100"}),{method:"GET"}),scope);
  }
  async getPurchaseReceipt(actor:CustomerActor,scope:ReceiptScope,id:string):Promise<PurchaseReceiptDetail>{
    if(actor.businessId!==scope.businessId||!uuid(scope.branchId)||!uuid(id))throw Error("Invalid purchase receipt scope.");
    return parsePurchaseReceipt(await this.scopedCustomerJson<unknown>(actor,"/v1/purchases/"+encodeURIComponent(id)+"?"+new URLSearchParams(scope),{method:"GET"}),scope,id);
  }
  async getPurchaseCatalog(actor:CustomerActor):Promise<PurchaseCatalogItem[]>{
    return parsePurchaseCatalog(await this.scopedCustomerJson<unknown>(actor,"/v1/catalog/items?"+new URLSearchParams({businessId:actor.businessId}),{method:"GET"}),actor.businessId);
  }
  async savePurchaseDraft(actor:CustomerActor,scope:DocumentScope,input:PurchaseDraftInput,revision?:{id:string;expectedUpdatedAt:string}):Promise<PurchaseOrder>{
    if(!canDraftPurchaseOrders(actor.role)||actor.businessId!==scope.businessId||input.businessId!==scope.businessId||input.branchId!==scope.branchId||input.expectedCurrencyCode!==scope.currencyCode||(revision&&!uuid(revision.id)))throw Error("Invalid or unauthorized draft scope.");
    const raw=await this.scopedCustomerJson<unknown>(actor,"/v1/purchase-orders"+(revision?"/"+encodeURIComponent(revision.id):""),{method:revision?"PATCH":"POST",body:JSON.stringify({...input,...(revision?{expectedUpdatedAt:revision.expectedUpdatedAt}:{})})});
    return verifySavedPurchaseDraft(parsePurchaseOrder(raw,scope,revision?.id??(raw as {order?:{id?:string}})?.order?.id??""),input,revision?.id);
  }
  async changeReviewedPurchaseStatus(actor:CustomerActor,scope:DocumentScope,order:PurchaseOrder,action:"issue"|"cancel"):Promise<PurchaseOrder>{
    if(!canControlPurchaseOrders(actor.role)||actor.businessId!==scope.businessId)throw Error("Order control is not authorized.");
    const body=reviewedPurchaseStatus(order,scope,action);
    const next=parsePurchaseOrder(await this.scopedCustomerJson<unknown>(actor,"/v1/purchase-orders/"+encodeURIComponent(order.id)+"/"+action,{method:"POST",body:JSON.stringify(body)}),scope,order.id);
    if(next.status!==(action==="issue"?"ISSUED":"CANCELLED"))throw Error("Order status not confirmed.");
    return next;
  }
  async getPurchaseOrders(actor:CustomerActor,scope:DocumentScope):Promise<OrderSummary[]>{
    if(actor.businessId!==scope.businessId||!uuid(scope.branchId))throw Error("Invalid purchase order scope.");
    return parsePurchaseOrders(await this.scopedCustomerJson<unknown>(actor,"/v1/purchase-orders?"+new URLSearchParams({businessId:scope.businessId,branchId:scope.branchId,limit:"100"}),{method:"GET"}),scope);
  }
  async getPurchaseOrder(actor:CustomerActor,scope:DocumentScope,id:string):Promise<PurchaseOrder>{
    if(actor.businessId!==scope.businessId||!uuid(scope.branchId)||!uuid(id))throw Error("Invalid purchase order scope.");
    return parsePurchaseOrder(await this.scopedCustomerJson<unknown>(actor,"/v1/purchase-orders/"+encodeURIComponent(id)+"?"+new URLSearchParams({businessId:scope.businessId,branchId:scope.branchId}),{method:"GET"}),scope,id);
  }
  async getCommercialDocuments(actor:CustomerActor,scope:DocumentScope):Promise<DocumentSummary[]>{
    if(actor.businessId!==scope.businessId||!uuid(scope.branchId))throw Error("Invalid document scope.");
    const raw=await this.scopedCustomerJson<unknown>(actor,"/v1/commercial-documents?"+new URLSearchParams({businessId:scope.businessId,branchId:scope.branchId,limit:"100"}),{method:"GET"});
    return parseDocumentDirectory(raw,scope);
  }
  async getCommercialDocument(actor:CustomerActor,scope:DocumentScope,id:string):Promise<CommercialDocument>{
    if(actor.businessId!==scope.businessId||!uuid(scope.branchId)||!uuid(id))throw Error("Invalid document scope.");
    const raw=await this.scopedCustomerJson<unknown>(actor,"/v1/commercial-documents/"+encodeURIComponent(id)+"?"+new URLSearchParams({businessId:scope.businessId}),{method:"GET"});
    return parseCommercialDocument(raw,scope,id);
  }
  managedDocumentLogo(path:string|null):string|null{
    return path&&path.startsWith("/v1/media/")&&uuid(path.slice(10))&&this.baseUrl.startsWith("https://")?this.baseUrl+path:null;
  }
  async downloadCommercialPdf(actor:CustomerActor,scope:DocumentScope,id:string,paper:"A5"|"80mm"|"58mm",share:boolean):Promise<Uint8Array>{
    if(actor.businessId!==scope.businessId||![scope.businessId,scope.branchId,id].every(uuid)||!["A5","80mm","58mm"].includes(paper)||!this.baseUrl.startsWith("https://"))throw Error("Invalid PDF scope or insecure connection.");
    const snapshot=await this.sessionFence.capture();
    const identity=await this.fetchAuthorized("/v1/me",{method:"GET"},snapshot.tokens.accessToken);
    if(!identity.ok)throw new SessionExpiredError();
    const me=await readJson<DesktopMe>(identity);
    if(me.user?.id!==actor.userId||!me.memberships?.some(m=>m.businessId===scope.businessId&&m.role===actor.role&&m.staffId===actor.staffId&&m.businessStatus==="ACTIVE"))throw new SessionExpiredError();
    await this.sessionFence.assert(snapshot);
    const path="/v1/commercial-documents/"+encodeURIComponent(id)+"/pdf?"+new URLSearchParams({businessId:scope.businessId,branchId:scope.branchId,paper,...(share?{purpose:"share"}:{})});
    const bytes=await this.readOfficialPdf(await this.fetchAuthorized(path,{method:"GET"},snapshot.tokens.accessToken));
    await this.sessionFence.assert(snapshot);return bytes;
  }

  async lookupDeviceReceiptEvidence(actor:CustomerActor,branchId:string,ids:readonly string[]):Promise<DeviceReceiptEvidenceResponse>{
    const raw=await this.scopedCustomerJson<unknown>(actor,"/v1/sync/device-receipt-evidence",{method:"POST",body:JSON.stringify({businessId:actor.businessId,branchId,clientMutationIds:ids})});
    return parseDeviceReceiptEvidence(raw,actor.businessId,branchId,ids);
  }
  private async scopedCustomerJson<T>(actor:CustomerActor,path:string,init:RequestInit):Promise<T>{
    const snapshot=await this.sessionFence.capture(),session=snapshot.tokens;
    const unchanged=()=>this.sessionFence.assert(snapshot);
    const identity=await this.fetchAuthorized("/v1/me",{method:"GET",cache:"no-store",redirect:"error"},session.accessToken);
    if(!identity.ok)throw new SessionExpiredError();
    const me=await readJson<DesktopMe>(identity);
    if(me.user?.id!==actor.userId||!me.memberships?.some(m=>m.businessId===actor.businessId&&m.role===actor.role&&m.staffId===actor.staffId))throw new SessionExpiredError();
    await unchanged();
    const response=await this.fetchAuthorized(path,{...init,cache:"no-store",redirect:"error"},session.accessToken);
    const data=await readJson<T&ApiErrorPayload>(response);
    await unchanged();
    if(response.status===401)throw new SessionExpiredError();
    if(!response.ok)throw apiError(response.status,data);
    return data;
  }

  getCustomers(businessId: string): Promise<DesktopCustomerListResponse> {
    const query = new URLSearchParams({ businessId });
    return this.authorizedJson<DesktopCustomerListResponse>(`/v1/customers?${query.toString()}`, {
      method: "GET",
    });
  }

  getSales(businessId: string, branchId: string): Promise<DesktopSaleListResponse> {
    const query = new URLSearchParams({ businessId, branchId });
    return this.authorizedJson<DesktopSaleListResponse>(`/v1/sales?${query.toString()}`, {
      method: "GET",
    });
  }

  getPostedSales(businessId:string,branchId:string,search:string):Promise<{sales:PostedSaleSummary[]}>{
    const query=new URLSearchParams({businessId,branchId,limit:"100"});
    if(search.trim())query.set("query",search.trim());
    return this.authorizedJson("/v1/sales?"+query,{method:"GET",cache:"no-store"});
  }

  async getPosElectronicReadiness(actor:CustomerActor,currencyCode:string):Promise<PosElectronicReadiness>{
    return parsePosElectronicReadiness(await this.scopedCustomerJson<unknown>(actor,"/v1/payments/hubtel/readiness?"+new URLSearchParams({businessId:actor.businessId}),{method:"GET"}),actor.businessId,currencyCode);
  }
  async preparePosElectronicCheckout(actor:CustomerActor,branchId:string,saleId:string,amountMinor:number,clientRequestId:string):Promise<string>{
    if(![actor.businessId,branchId,saleId,clientRequestId].every(uuid))throw Error("Invalid original payment scope.");
    const path="/v1/sales/"+encodeURIComponent(saleId),query="?"+new URLSearchParams({businessId:actor.businessId});
    const raw=await this.scopedCustomerJson<{sale:PostedSaleDetail}>(actor,path+query,{method:"GET"});
    if(!collectiblePosSale(raw.sale,actor.businessId,branchId,saleId,amountMinor))throw Error("Original unpaid sale does not match this branch.");
    return parsePosHostedCheckout(await this.scopedCustomerJson<unknown>(actor,path+"/hubtel/checkout",{method:"POST",body:JSON.stringify({businessId:actor.businessId,clientRequestId})}),saleId,amountMinor);
  }
  async verifyPosElectronicPayment(actor:CustomerActor,branchId:string,saleId:string,amountMinor:number):Promise<"PAID"|"UNPAID"|"REFUND_REVIEW">{
    if(![actor.businessId,branchId,saleId].every(uuid))throw Error("Invalid original payment scope.");
    const path="/v1/sales/"+encodeURIComponent(saleId);
    const raw=await this.scopedCustomerJson<{sale:PostedSaleDetail}>(actor,path+"?"+new URLSearchParams({businessId:actor.businessId}),{method:"GET"});
    if(!collectiblePosSale(raw.sale,actor.businessId,branchId,saleId,amountMinor))throw Error("Original unpaid sale does not match this branch.");
    const verified=await this.scopedCustomerJson<{result:{saleId:string;state:"PAID"|"UNPAID"|"REFUND_REVIEW"}}>(actor,path+"/hubtel/verify",{method:"POST",body:JSON.stringify({businessId:actor.businessId})});
    if(verified.result?.saleId!==saleId||!["PAID","UNPAID","REFUND_REVIEW"].includes(verified.result.state))throw Error("Original payment could not be verified.");
    return verified.result.state;
  }
  getPostedSale(businessId:string,saleId:string):Promise<{sale:PostedSaleDetail}>{
    return this.authorizedJson("/v1/sales/"+encodeURIComponent(saleId)+"?"+new URLSearchParams({businessId}),{method:"GET",cache:"no-store"});
  }

  getSaleQuote(businessId:string,branchId:string,customerId:string|null,lines:ReadonlyArray<{itemId:string;unitCode:string;quantity:number}>):Promise<unknown>{
    return this.authorizedJson("/v1/pricing/quote",{method:"POST",cache:"no-store",body:JSON.stringify({businessId,branchId,customerId,lines})});
  }

  getFinancialReport(userId:string,businessId:string,branchId:string|null,role:string,range:string):Promise<FinancialSummaryReport>{
    return this.scopedReport(userId,businessId,branchId,role,"financial-summary",{range});
  }
  getCreditAging(userId:string,businessId:string,branchId:string|null,role:string):Promise<CreditAgingReport>{
    return this.scopedReport(userId,businessId,branchId,role,"credit-aging",{});
  }
  getCashForecast(userId:string,businessId:string,branchId:string|null,role:string,days:7|14|30):Promise<CashForecastResponse>{
    return this.scopedReport(userId,businessId,branchId,role,"cash-forecast",{days:String(days)});
  }
  private async scopedReport<T>(userId:string,businessId:string,branchId:string|null,role:string,endpoint:"financial-summary"|"credit-aging"|"cash-forecast",params:Record<string,string>):Promise<T>{
    const snapshot=await this.sessionFence.capture(),session=snapshot.tokens;
    const unchanged=()=>this.sessionFence.assert(snapshot);
    const identity=await this.fetchAuthorized("/v1/me",{method:"GET",cache:"no-store",redirect:"error"},session.accessToken);
    if(!identity.ok)throw new SessionExpiredError();
    const me=await readJson<DesktopMe>(identity);
    if(me.user?.id!==userId||!me.memberships?.some(m=>m.businessId===businessId&&m.role===role))throw new SessionExpiredError();
    await unchanged();
    const response=await this.fetchAuthorized("/v1/reports/"+endpoint+"?"+new URLSearchParams({businessId,...(branchId?{branchId}:{}),...params}),{method:"GET",cache:"no-store",redirect:"error"},session.accessToken);
    if(response.status===401)throw new SessionExpiredError();
    const payload=await readJson<T&ApiErrorPayload>(response);
    await unchanged();
    if(!response.ok)throw apiError(response.status,payload);
    return payload;
  }

  getDashboardKpis(businessId: string, branchId: string): Promise<DesktopDashboardKpis> {
    const query = new URLSearchParams({ businessId, branchId });
    return this.authorizedJson<DesktopDashboardKpis>(`/v1/dashboard/kpis?${query.toString()}`, {
      method: "GET",
    });
  }

  getReportSummary(businessId: string, branchId: string): Promise<DesktopReportSummary> {
    const query = new URLSearchParams({ businessId, branchId });
    return this.authorizedJson<DesktopReportSummary>(`/v1/reports/summary?${query.toString()}`, {
      method: "GET",
    });
  }

  getActivityFeed(businessId: string, branchId: string): Promise<{ items: DesktopActivityItem[] }> {
    const query = new URLSearchParams({ businessId, branchId });
    return this.authorizedJson<{ items: DesktopActivityItem[] }>(`/v1/dashboard/activity?${query.toString()}`, {
      method: "GET",
    });
  }

  /** One pinned workspace and session for an economic submission; never replay a
   * request under a new identity after an unauthorized response. */
  async pushForWorkspace(actor:{userId:string;businessId:string;branchId:string;role:string;staffId:string|null},request:SyncPushRequest):Promise<SyncResponse>{
    if(!request.mutations.length||request.mutations.some(m=>m.businessId!==actor.businessId||m.branchId!==actor.branchId))throw Error("Mutation workspace differs from current branch.");
    if(this.options.deviceKey&&request.mutations.some(m=>m.clientId!==this.options.deviceKey))throw Error("Queued device identity differs from this installation. Preserve the record for reconciliation.");
    const snapshot=await this.sessionFence.capture(),session=snapshot.tokens;
    const unchanged=()=>this.sessionFence.assert(snapshot);
    const identity=await this.fetchAuthorized("/v1/me",{method:"GET",cache:"no-store",redirect:"error"},session.accessToken);
    if(!identity.ok)throw new SessionExpiredError();
    const me=await readJson<DesktopMe>(identity);
    if(me.user?.id!==actor.userId||!me.memberships?.some(m=>m.businessId===actor.businessId&&m.role===actor.role&&m.staffId===actor.staffId&&m.businessStatus==="ACTIVE"))throw new SessionExpiredError();
    if(!me.client?.deviceKey||me.client.platform!==this.options.platform||request.mutations.some(m=>m.clientId!==me.client.deviceKey)||(this.options.deviceKey&&me.client.deviceKey!==this.options.deviceKey))throw new DesktopApiError("The authenticated device does not match the original queued device. No transaction was submitted.",409,"DEVICE_IDENTITY_REVIEW_REQUIRED");
    await unchanged();
    const response=await this.fetchAuthorized("/v1/sync",{method:"POST",cache:"no-store",redirect:"error",body:JSON.stringify(request)},session.accessToken);
    if(response.status===401)throw new SessionExpiredError();
    const payload=await readJson<SyncResponse&ApiErrorPayload>(response);
    await unchanged();
    if(!response.ok)throw apiError(response.status,payload);
    return payload;
  }

  // -- Sync transport -----------------------------------------------------

  push(request: SyncPushRequest): Promise<SyncResponse> {
    return this.authorizedJson<SyncResponse>("/v1/sync", {
      method: "POST",
      body: JSON.stringify(request),
    });
  }

  /** Download a server-issued PDF under one unchanged authenticated session. */
  async downloadReceiptPdf(businessId:string,branchId:string,saleId:string,paper:"A5"|"80mm"|"58mm"):Promise<Uint8Array>{
    if(!this.baseUrl.startsWith("https://"))throw new Error("Receipt delivery requires HTTPS.");
    if(![businessId,branchId,saleId].every(id=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)))throw new Error("Invalid receipt scope.");
    if(!["A5","80mm","58mm"].includes(paper))throw new Error("Unsupported paper size.");
    const snapshot=await this.sessionFence.capture(),session=snapshot.tokens;
    const response=await this.fetchAuthorized("/v1/sales/"+encodeURIComponent(saleId)+"/receipt.pdf?"+new URLSearchParams({businessId,branchId,paper}),{method:"GET",cache:"no-store",redirect:"error"},session.accessToken);
    const bytes=await this.readOfficialPdf(response);
    await this.sessionFence.assert(snapshot);
    return bytes;
  }

  private async readOfficialPdf(response:Response):Promise<Uint8Array>{
    if(response.status===401)throw new SessionExpiredError();
    if(!response.ok)throw new Error("The server could not release a verified PDF.");
    if(response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase()!=="application/pdf")throw new Error("The server did not return a PDF.");
    const limit=6_000_000;
    if(Number(response.headers.get("content-length")??0)>limit)throw new Error("Receipt PDF exceeds the size limit.");
    const reader=response.body?.getReader();
    if(!reader)throw new Error("Receipt PDF is empty.");
    const chunks:Uint8Array[]=[];let size=0;
    try{
      while(true){
        const next=await reader.read();if(next.done)break;
        size+=next.value.byteLength;
        if(size>limit){await reader.cancel();throw new Error("Receipt PDF exceeds the size limit.");}
        chunks.push(next.value);
      }
    }finally{reader.releaseLock();}
    const bytes=new Uint8Array(size);let offset=0;
    for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
    if(size<100||String.fromCharCode(...bytes.slice(0,5))!=="%PDF-")throw new Error("Invalid receipt PDF.");
    return bytes;
  }

  // -- Internals ----------------------------------------------------------

  private async authorizedJson<T>(path:string,init:RequestInit):Promise<T>{
    let snapshot=await this.sessionFence.capture();
    let response=await this.fetchAuthorized(path,init,snapshot.tokens.accessToken);
    if(response.status===401){
      snapshot=await this.sessionFence.refresh(snapshot,token=>this.requestRefresh(token));
      await this.sessionFence.assert(snapshot);
      response=await this.fetchAuthorized(path,init,snapshot.tokens.accessToken);
      if(response.status===401){
        await this.sessionFence.invalidate(snapshot);
        throw new SessionExpiredError();
      }
    }
    const payload=await readJson<T&ApiErrorPayload>(response);
    await this.sessionFence.assert(snapshot);
    if(!response.ok)throw apiError(response.status,payload);
    return payload;
  }

  private fetchAuthorized(path:string,init:RequestInit,accessToken:string):Promise<Response>{
    const headers:Record<string,string>={authorization:`Bearer ${accessToken}`};
    if(init.body!==undefined)headers["content-type"]="application/json";
    return this.fetchImpl(this.baseUrl+path,{...init,redirect:"error",cache:"no-store",credentials:"omit",headers});
  }

  private async requestRefresh(refreshToken:string):Promise<SessionTokens|null>{
    const response=await this.fetchImpl(this.baseUrl+"/v1/auth/refresh",{method:"POST",redirect:"error",cache:"no-store",credentials:"omit",headers:{"content-type":"application/json"},body:JSON.stringify({refreshToken})});
    const payload=await readJson<{ session?: SessionTokens }&ApiErrorPayload>(response);
    if(!response.ok||!isSessionTokens(payload.session))return null;
    return payload.session;
  }

}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function readJson<T>(response: Response): Promise<T> {
  const text = await response.text();
  if (!text) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new DesktopApiError(
      "TradeOS returned an unreadable response.",
      502,
      "INVALID_API_RESPONSE",
    );
  }
}

function apiError(statusCode: number, payload: ApiErrorPayload): DesktopApiError {
  return new DesktopApiError(
    payload.message ?? "TradeOS could not complete the request.",
    statusCode,
    payload.error ?? "API_REQUEST_FAILED",
  );
}

function isSessionTokens(value: unknown): value is SessionTokens {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Partial<SessionTokens>;
  return (
    typeof row.accessToken === "string" && row.accessToken.length > 0 &&
    typeof row.refreshToken === "string" && row.refreshToken.length > 0 &&
    typeof row.accessExpiresAt === "string" && row.accessExpiresAt.length > 0 &&
    typeof row.refreshExpiresAt === "string" && row.refreshExpiresAt.length > 0
  );
}
