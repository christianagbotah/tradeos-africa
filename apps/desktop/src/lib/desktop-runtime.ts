/**
 * DesktopRuntime — the desktop analogue of MobileRuntime.
 *
 * Owns:
 *   - Session lifecycle (login, bootstrap, logout, session-expired handling)
 *   - Active business/branch selection (restored from persistence)
 *   - The `OfflineMutationQueue` from `@tradeos/client-core/sync-runtime`
 *   - Sale capture via server-authoritative SALE_CREATE mutations
 *   - Queue state (pending / blocked / failed) for the UI
 *
 * The runtime never auto-activates sample data. On any auth/connectivity
 * failure it surfaces a truthful state (SIGNED_OUT, NEEDS_BUSINESS,
 * API_UNAVAILABLE, etc.) so the UI can render an honest screen.
 */

import {
  OfflineMutationQueue,stampNativeMutation,matchesNativeCaptureActor,selectHeldDeviceReceiptIds,isMutationServerReady,
  type QueuedMutation,type FlushSummary,
  type QueueSnapshotStorage,
  type QueueState,
  type SyncTransport,
} from "@tradeos/client-core/sync-runtime";
import {
  NoSessionError,
  SessionExpiredError,
  type DesktopApiClient,
  type DesktopBusinessContext,
  type DesktopCatalogItem,
  type DesktopInventoryItem,
  type DesktopMembership,
  type DesktopUser,
} from "./desktop-api-client.js";
import {canRecordDesktopReceipt,eligibleReceivingAccounts,validCustomerRecord,type CustomerReceiptInput} from "./customer-directory.js";
import {desktopCartStockError,desktopStockFactor,DesktopStockLimitError} from "./desktop-stock-guard.js";
import {lastKnownSellableStock} from "./stock-evidence.js";
import { buildSaleMutation } from "./sale-mutation.js";
import type {
  DesktopCartLine,
  DesktopPaymentMethod,
  DesktopCheckoutMethod,
  DesktopSellableItem,
} from "./types.js";
import type { DesktopPersistence } from "./desktop-persistence.js";

type RuntimeApi = Pick<
  DesktopApiClient,
  | "login"
  | "getMe"
  | "getBusinessContext"
  | "getWorkspaceOptions"
  | "getCatalog"
  | "getInventory"
  | "getCustomers"
  | "getCustomerDirectory"
  | "getCustomerDetails"
  | "createCustomerContact"
  | "updateCustomerContact"
  | "updateCustomerCredit"
  | "lookupDeviceReceiptEvidence"
  | "getReceivingAccounts"
  | "getSales"
  | "getPostedSales"
  | "getPostedSale"
  | "getSaleQuote"
  | "saveSupplierContact"
  | "getSupplierDirectory"
  | "getSupplierDetail"
  | "getPurchaseReceipts"
  | "getPurchaseReceipt"
  | "getPurchaseCatalog"
  | "savePurchaseDraft"
  | "changeReviewedPurchaseStatus"
  | "getPurchaseOrders"
  | "getPurchaseOrder"
  | "getCommercialDocuments"
  | "getCommercialDocument"
  | "managedDocumentLogo"
  | "downloadCommercialPdf"
  | "downloadReceiptPdf"
  | "getDashboardKpis"
  | "getReportSummary"
  | "getFinancialReport"
  | "getCreditAging"
  | "getCashForecast"
  | "getActivityFeed"
  | "push"
  | "pushForWorkspace"
  | "logout"
> & SyncTransport & Partial<Pick<DesktopApiClient,"getPosElectronicReadiness"|"preparePosElectronicCheckout"|"verifyPosElectronicPayment">>;

// ---------------------------------------------------------------------------
// Bootstrap states
// ---------------------------------------------------------------------------

export type DesktopReadyState = {
  status: "READY";
  user: DesktopUser;
  membership: DesktopMembership;
  business: DesktopBusinessContext["business"];
  branch: DesktopBusinessContext["branches"][number];
  queue: QueueState;
};

export type DesktopBootstrapState =
  | { status: "SIGNED_OUT"; queue: QueueState }
  | { status: "NEEDS_BUSINESS"; user: DesktopUser; queue: QueueState }
  | { status: "SESSION_EXPIRED"; queue: QueueState }
  | DesktopReadyState;

// ---------------------------------------------------------------------------
// Commerce snapshot
// ---------------------------------------------------------------------------

export type DesktopCommerceSnapshot = {
  source: "LIVE" | "CACHE";
  fetchedAt: string;
  warning: string | null;
  items: DesktopSellableItem[];
};

// ---------------------------------------------------------------------------
// Sale capture result
// ---------------------------------------------------------------------------

export type DesktopSaleCaptureResult = {
  clientMutationId: string;
  outcome: "SYNCED" | "PENDING" | "NEEDS_REVIEW";
  completedSale?:{saleId:string;totalMinor:number};
  pendingElectronicSale?:{saleId:string;totalMinor:number};
  queue: QueueState;
  errorCode?: string;
  errorMessage?: string;
};

// ---------------------------------------------------------------------------
// Runtime errors
// ---------------------------------------------------------------------------

export class DesktopRuntimeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DesktopRuntimeError";
  }
}

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

export type DesktopRuntimeOptions = {
  api: RuntimeApi;
  persistence: DesktopPersistence;
  queueStorage: QueueSnapshotStorage;
  now: () => string;
  createMutationId: () => string;
};

const SALE_ROLES = new Set(["OWNER", "ADMIN", "MANAGER", "CASHIER", "SALES", "STAFF"]);

// ---------------------------------------------------------------------------
// Runtime
// ---------------------------------------------------------------------------

export class DesktopRuntime {
  readonly queue: OfflineMutationQueue;
  /** The underlying API client — exposed so screens can call read-only endpoints directly. */
  readonly api: RuntimeApi;
  private current: DesktopReadyState | null = null;
  private actor(ready:Pick<DesktopReadyState,"user"|"membership">){return {userId:ready.user.id,role:ready.membership.role,staffId:ready.membership.staffId};}
  private enqueueForActor(ready:DesktopReadyState,mutation:QueuedMutation){return this.queue.enqueue(stampNativeMutation(mutation,this.actor(ready)));}
  private saleBusy=false;
  private syncBusy=false;
  private transitionBusy=false;
  private assertIdle(){
    if(this.saleBusy||this.syncBusy||this.transitionBusy)throw new DesktopRuntimeError("Wait for the current transaction or synchronization to finish.");
  }
  private async sessionTransition<T>(action:()=>Promise<T>):Promise<T>{
    this.assertIdle();this.transitionBusy=true;
    try{return await action();}finally{this.transitionBusy=false;}
  }
  private sameScope(a:DesktopReadyState|null,b:DesktopReadyState){
    return !!a&&a.user.id===b.user.id&&a.business.id===b.business.id&&a.branch.id===b.branch.id&&a.membership.staffId===b.membership.staffId&&a.membership.role===b.membership.role;
  }

  constructor(private readonly options: DesktopRuntimeOptions) {
    this.api = options.api;
    this.queue = new OfflineMutationQueue(options.queueStorage, {
      now: options.now,
      createMutationId: options.createMutationId,
    });
  }

  // -- Bootstrap / session lifecycle --------------------------------------

  async bootstrap():Promise<DesktopBootstrapState>{return this.sessionTransition(()=>this.bootstrapCore());}
  private async bootstrapCore(): Promise<DesktopBootstrapState> {
    this.current=null;
    // No session-store check here — the API client throws NoSessionError if
    // there are no tokens, which we map to SIGNED_OUT.
    let me;
    try {
      me = await this.options.api.getMe();
    } catch (error) {
      if (error instanceof SessionExpiredError || error instanceof NoSessionError) {
        return this.signedOut();
      }
      throw error;
    }

    const memberships = me.memberships.filter((m) => m.businessStatus === "ACTIVE");
    if (memberships.length === 0) {
      this.current = null;
      return {
        status: "NEEDS_BUSINESS",
        user: me.user,
        queue: await this.queue.getState(null),
      };
    }

    const saved = await this.options.persistence.loadWorkspaceSelection();
    const membership = memberships.find((m) => m.businessId === saved?.businessId) ?? memberships[0]!;
    const context = await this.options.api.getBusinessContext(membership.businessId);
    if(context.business.id!==membership.businessId||context.membership.role!==membership.role||context.membership.staffId!==membership.staffId){this.current=null;throw new DesktopRuntimeError("Business membership could not be verified.");}
    const activeBranches = context.branches.filter((b) => b.active);
    const branch = (saved?.businessId === membership.businessId
      ? activeBranches.find((b) => b.id === saved.branchId)
      : undefined)
      ?? activeBranches.find((b) => b.code === "MAIN")
      ?? activeBranches[0];

    if (!branch) {
      this.current = null;
      throw new DesktopRuntimeError("This TradeOS business has no active branch available on desktop.");
    }

    await this.options.persistence.saveWorkspaceSelection({
      businessId: membership.businessId,
      branchId: branch.id,
    });

    const ready: DesktopReadyState = {
      status: "READY",
      user: me.user,
      membership,
      business: context.business,
      branch,
      queue: await this.queue.getState(membership.businessId,branch.id,this.actor({user:me.user,membership})),
    };
    this.current = ready;
    return ready;
  }

  async inspectWorkspace(businessId:string){
    const ready=this.requireReady();
    const result=await this.api.getWorkspaceOptions(ready.user.id,businessId);
    if(!this.sameScope(this.current,ready))throw new DesktopRuntimeError("The current workspace changed. Reopen the selector.");
    return {
      memberships:result.me.memberships.filter(m=>m.businessStatus==="ACTIVE").map(m=>({id:m.businessId,name:m.businessName,role:m.role})),
      branches:result.context.branches.filter(b=>b.active).map(b=>({id:b.id,name:b.name,code:b.code}))
    };
  }

  async switchWorkspace(businessId:string,branchId:string):Promise<DesktopReadyState>{
    return this.sessionTransition(async()=>{
      const previous=this.requireReady();
      try{
        const {me,context}=await this.api.getWorkspaceOptions(previous.user.id,businessId);
        const membership=me.memberships.find(m=>m.businessId===businessId&&m.businessStatus==="ACTIVE");
        const branch=context.branches.find(b=>b.id===branchId&&b.active);
        if(me.user.id!==previous.user.id||!membership||!branch||context.business.id!==businessId||context.business.status!=="ACTIVE"||context.membership.role!==membership.role||context.membership.staffId!==membership.staffId)throw new DesktopRuntimeError("Select an authorized active business and branch.");
        const queue=await this.queue.getState(businessId,branch.id,this.actor({user:me.user,membership}));
        const next:DesktopReadyState={status:"READY",user:me.user,membership,business:context.business,branch,queue};
        await this.options.persistence.saveWorkspaceSelection({businessId,branchId:branch.id});
        this.current=next;
        return next;
      }catch(e){
        if(e instanceof SessionExpiredError||e instanceof NoSessionError)this.current=null;
        throw e;
      }
    });
  }

  async login(identifier: string, password: string): Promise<DesktopBootstrapState> {
    return this.sessionTransition(async()=>{this.current=null;await this.options.api.login(identifier,password);return this.bootstrapCore();});
  }

  async logout(): Promise<void> {
    await this.sessionTransition(async()=>{this.current=null;await this.options.api.logout();});
  }

  /** Surface a session-expired signal from the UI layer. */
  async handleSessionExpired(): Promise<DesktopBootstrapState> {
    return this.sessionTransition(async()=>{this.current=null;return {status:"SESSION_EXPIRED",queue:await this.queue.getState(null)};});
  }

  // -- Commerce -----------------------------------------------------------

  async loadCommerce(online: boolean): Promise<DesktopCommerceSnapshot> {
    const ready = this.requireReady();
    if (online) {
      try {
        const [catalog, inventory] = await Promise.all([
          this.options.api.getCatalog(ready.membership.businessId),
          this.options.api.getInventory(ready.membership.businessId, ready.branch.id),
        ]);
        const fetchedAt = this.options.now();
        await Promise.all([
          this.options.persistence.saveCatalogCache(ready.membership.businessId, { fetchedAt, items: catalog.items }),
          this.options.persistence.saveInventoryCache(ready.membership.businessId, ready.branch.id, { fetchedAt, items: inventory.items }),
        ]);
        return {
          source: "LIVE",
          fetchedAt,
          warning: null,
          items: projectSellableItems(catalog.items, inventory.items),
        };
      } catch (error) {
        if (error instanceof SessionExpiredError) throw error;
        return this.loadCachedCommerce(ready, "Live catalog refresh failed. Showing last-known catalog and stock.");
      }
    }
    return this.loadCachedCommerce(ready, "Offline · showing last-known catalog and stock.");
  }

  // -- Sale capture -------------------------------------------------------

  async captureSale(input: {
    cart: readonly DesktopCartLine[];
    paymentMethod: DesktopPaymentMethod|DesktopCheckoutMethod;
    customerId?: string | undefined;
    online: boolean;
  }): Promise<DesktopSaleCaptureResult> {
    this.assertIdle();
    this.saleBusy=true;
    try{
    const ready = this.requireReady();
    if (!SALE_ROLES.has(ready.membership.role)) {
      throw new DesktopRuntimeError("Your current role does not have permission to create sales.");
    }

    if(input.paymentMethod==="ELECTRONIC"){
      if(!input.online||!this.api.getPosElectronicReadiness||!this.api.preparePosElectronicCheckout||ready.business.currencyCode!=="GHS")throw new DesktopStockLimitError("Electronic collection requires an online supported provider.");
      const provider=await this.api.getPosElectronicReadiness({...this.actor(ready),businessId:ready.business.id},ready.business.currencyCode);
      if(!provider.enabled||provider.provider!=="HUBTEL"||!this.sameScope(this.current,ready))throw new DesktopStockLimitError("The selected electronic provider is not ready. Choose Cash or direct MoMo.");
    }
    // No mutation is allocated before stock validation. Online cannot
    // silently fall back to stale stock when the fresh request fails.
    const commerce=await this.loadCommerce(input.online);
    if(input.online&&commerce.source!=="LIVE")throw new DesktopStockLimitError("Current branch stock could not be verified. Refresh before charging.");
    if(!this.sameScope(this.current,ready))throw new DesktopStockLimitError("Workspace changed. Review the original cart.");
    const stockError=desktopCartStockError(input.cart,commerce.items);
    if(stockError)throw new DesktopStockLimitError(stockError);
    const ids=new Set(input.cart.filter(l=>commerce.items.some(i=>i.itemId===l.itemId&&i.unitCode===l.saleUnitCode&&i.trackStock)).map(l=>l.itemId));
    if(ids.size){
     const previous=await this.queue.getSnapshot();
     if([...previous.pending,...previous.failed.map(f=>f.mutation)].some(m=>{
      if(m.businessId!==ready.business.id||m.branchId!==ready.branch.id||m.mutationType!=="SALE_CREATE")return false;
      const lines=(m.payload as {lines?:Array<{itemId?:string}>})?.lines;
      return !Array.isArray(lines)||lines.some(l=>!!l.itemId&&ids.has(l.itemId));
     }))throw new DesktopStockLimitError("An earlier sale of this product is awaiting sync or review. Resolve it before selling more.");
    }
    if(!this.sameScope(this.current,ready))throw new DesktopStockLimitError("Workspace changed. Review the original cart.");
    const clientMutationId = this.options.createMutationId();
    const mutation = buildSaleMutation({
      clientId: await this.options.persistence.getOrCreateDeviceKey(),
      clientMutationId,
      businessId: ready.membership.businessId,
      branchId: ready.branch.id,
      currencyCode: ready.business.currencyCode,
      paymentMethod: input.paymentMethod,
      occurredAt: this.options.now(),
      cart: input.cart,
      ...(input.customerId ? { customerId: input.customerId } : {}),
    });

    const enqueued = await this.enqueueForActor(ready,mutation);
    if (!enqueued) {
      throw new DesktopRuntimeError("This sale is already present in the offline queue.");
    }

    if (input.online) {
      try {
        await this.flushCurrent(ready,true);
      } catch {
        // The economic mutation is already durable. Network failure leaves it pending.
      }
    }

    const snapshot = await this.queue.getSnapshot();
    const failed = snapshot.failed.find((entry) => entry.mutation.clientMutationId === clientMutationId);
    const queue = await this.queue.getState(ready.membership.businessId,ready.branch.id,this.actor(ready));
    if(this.sameScope(this.current,ready))this.current = { ...ready, queue };

    if (failed) {
      return {
        clientMutationId,
        outcome: "NEEDS_REVIEW",
        queue,
        ...(failed.result.errorCode ? { errorCode: failed.result.errorCode } : {}),
        ...(failed.result.errorMessage ? { errorMessage: failed.result.errorMessage } : {}),
      };
    }
    if (snapshot.pending.some((entry) => entry.clientMutationId === clientMutationId)) {
      return { clientMutationId, outcome: "PENDING", queue };
    }
    const electronic=this.queue.getElectronicSale(clientMutationId,ready.membership.businessId,ready.branch.id);
    if(input.paymentMethod==="ELECTRONIC"&&electronic?.status==="AWAITING_PAYMENT")return {clientMutationId,outcome:"SYNCED",queue,pendingElectronicSale:{saleId:electronic.saleId,totalMinor:electronic.totalMinor}};
    const completedSale=this.queue.getCompletedSale(clientMutationId,ready.membership.businessId,ready.branch.id);
    return completedSale
      ?{clientMutationId,outcome:"SYNCED",queue,completedSale}
      :{clientMutationId,outcome:"NEEDS_REVIEW",queue,errorCode:"COMPLETION_UNVERIFIED",errorMessage:"Completed sale and final amount could not be verified. Check sales history and sync evidence before recording another sale."};
    }finally{this.saleBusy=false;}
  }

  async recordCustomerReceipt(input:CustomerReceiptInput,online:boolean){
    this.assertIdle();this.saleBusy=true;
    try{
      const ready=this.requireReady();
      if(!online||!canRecordDesktopReceipt(ready.membership.role))throw new DesktopRuntimeError("An authorized online workspace is required.");
      if(!Number.isSafeInteger(input.amountMinor)||input.amountMinor<=0)throw new DesktopRuntimeError("Enter a positive receipt amount.");
      const actor={userId:ready.user.id,businessId:ready.business.id,role:ready.membership.role,staffId:ready.membership.staffId};
      const [detail,rawAccounts]=await Promise.all([this.api.getCustomerDetails(actor,input.customerId),this.api.getReceivingAccounts(actor,ready.branch.id)]);
      if(!validCustomerRecord(detail.customer)||detail.customer.id!==input.customerId||!detail.customer.active)throw new DesktopRuntimeError("Select an active verified customer.");
      if(!eligibleReceivingAccounts(rawAccounts,ready.business.id,ready.branch.id,ready.business.currencyCode).some(a=>a.id===input.moneyAccountId&&a.method===input.method))throw new DesktopRuntimeError("Select a current receiving account for this branch and payment method.");
      const prior=await this.queue.getSnapshot();
      const same=(m:{businessId:string;mutationType:string;payload:unknown})=>m.businessId===ready.business.id&&m.mutationType==="CUSTOMER_PAYMENT_CREATE"&&!!m.payload&&typeof m.payload==="object"&&(m.payload as Record<string,unknown>).customerId===input.customerId;
      if(prior.pending.some(same)||prior.failed.some(f=>same(f.mutation)))throw new DesktopRuntimeError("A receipt for this customer needs synchronization or review. Do not enter a replacement.");
      const clientMutationId=this.options.createMutationId();
      const mutation={clientId:await this.options.persistence.getOrCreateDeviceKey(),clientMutationId,businessId:ready.business.id,branchId:ready.branch.id,mutationType:"CUSTOMER_PAYMENT_CREATE" as const,occurredAt:this.options.now(),payload:{...input}};
      try{
        if(!await this.enqueueForActor(ready,mutation))return {clientMutationId,outcome:"NEEDS_REVIEW" as const};
        try{await this.flushCurrent(ready,true);}catch{/* Durable pending receipt retains its original ID. */}
        const snapshot=await this.queue.getSnapshot();
        const queue=await this.queue.getState(ready.business.id,ready.branch.id,this.actor(ready));
        if(this.sameScope(this.current,ready))this.current={...ready,queue};
        if(snapshot.failed.some(f=>f.mutation.clientMutationId===clientMutationId))return {clientMutationId,outcome:"NEEDS_REVIEW" as const};
        if(snapshot.pending.some(m=>m.clientMutationId===clientMutationId))return {clientMutationId,outcome:"PENDING" as const};
        const payment=this.queue.getCompletedCustomerPayment(clientMutationId,ready.business.id,ready.branch.id);
        return payment?{clientMutationId,outcome:"SYNCED" as const,payment}:{clientMutationId,outcome:"NEEDS_REVIEW" as const};
      }catch{return {clientMutationId,outcome:"NEEDS_REVIEW" as const};}
    }finally{this.saleBusy=false;}
  }

  // -- Sync flush ---------------------------------------------------------

  async flush(online: boolean): Promise<FlushSummary> {
    this.assertIdle();
    const ready=this.requireReady();
    return this.flushCurrent(ready,online);
  }
  private async flushCurrent(ready:DesktopReadyState,online:boolean):Promise<FlushSummary>{
    if(this.syncBusy||!this.sameScope(this.current,ready))throw new DesktopRuntimeError("Current synchronization scope is unavailable.");
    this.syncBusy=true;
    try{
      const summary=await this.queue.flush({
        activeBusinessId:ready.business.id,activeBranchId:ready.branch.id,activeActor:this.actor(ready),online,
        transport:{push:request=>this.options.api.pushForWorkspace({userId:ready.user.id,businessId:ready.business.id,branchId:ready.branch.id,role:ready.membership.role,staffId:ready.membership.staffId},request)}
      });
      if(this.sameScope(this.current,ready))this.current={...this.current!,queue:{pending:summary.pending,blocked:summary.blocked,failed:summary.failed}};
      return summary;
    }finally{this.syncBusy=false;}
  }
  async getQueueReview(){
    const ready=this.requireReady();
    const snapshot=await this.queue.getSnapshot();
    if(!this.sameScope(this.current,ready))throw new DesktopRuntimeError("Workspace changed during queue review.");
    const inBranch=(m:QueuedMutation)=>m.businessId===ready.business.id&&m.branchId===ready.branch.id;
    const scoped=(m:QueuedMutation)=>inBranch(m)&&matchesNativeCaptureActor(m,this.actor(ready));
    const safe=(s:unknown)=>typeof s==="string"&&/^[A-Z0-9_]{1,80}$/.test(s)?s:"REVIEW_REQUIRED";
    return {
      pending:snapshot.pending.filter(scoped).map(m=>({id:m.clientMutationId,type:safe(m.mutationType),occurredAt:m.occurredAt,ready:isMutationServerReady(m)})),
      failed:snapshot.failed.filter(f=>scoped(f.mutation)).map(f=>({id:f.mutation.clientMutationId,type:safe(f.mutation.mutationType),occurredAt:f.mutation.occurredAt,code:safe(f.result.errorCode)})),
      unattributedPending:snapshot.pending.filter(m=>inBranch(m)&&!m.capturedBy).length,
      unattributedFailed:snapshot.failed.filter(f=>inBranch(f.mutation)&&!f.mutation.capturedBy).length,
      otherPending:snapshot.pending.filter(m=>!scoped(m)).length,
      otherFailed:snapshot.failed.filter(f=>!scoped(f.mutation)).length
    };
  }

  // -- Accessors ----------------------------------------------------------

  getCurrentReadyState(): DesktopReadyState | null {
    return this.current;
  }

  async getHeldReceiptEvidence(){
    const ready=this.requireReady();
    if(!["OWNER","ADMIN","MANAGER","ACCOUNTANT"].includes(ready.membership.role))throw Error("An authorized supervisor is required.");
    const deviceKey=await this.options.persistence.getOrCreateDeviceKey();
    const snapshot=await this.queue.getSnapshot();
    const scope={businessId:ready.business.id,branchId:ready.branch.id,deviceKey,actor:this.actor(ready)};
    const selected=selectHeldDeviceReceiptIds(snapshot,scope);
    if(!this.sameScope(this.current,ready))throw Error("Workspace changed during receipt review.");
    const evidence=selected.ids.length?await this.api.lookupDeviceReceiptEvidence({...this.actor(ready),businessId:scope.businessId},scope.branchId,selected.ids):null;
    if(!this.sameScope(this.current,ready))throw Error("Workspace changed during receipt review.");
    return {total:selected.total,unqueryable:selected.unqueryable,items:evidence?.items??[]};
  }

  async getQueueState(): Promise<QueueState> {
    return this.queue.getState(this.current?.membership.businessId ?? null,this.current?.branch.id,this.current?this.actor(this.current):undefined);
  }

  // -- Internals ----------------------------------------------------------

  private requireReady(): DesktopReadyState {
    if (!this.current) {
      throw new DesktopRuntimeError("Open an active TradeOS business before using desktop commerce.");
    }
    return this.current;
  }

  private async loadCachedCommerce(ready: DesktopReadyState, warning: string): Promise<DesktopCommerceSnapshot> {
    const [catalog, inventory] = await Promise.all([
      this.options.persistence.loadCatalogCache(ready.membership.businessId),
      this.options.persistence.loadInventoryCache(ready.membership.businessId, ready.branch.id),
    ]);
    if (!catalog || !inventory) {
      throw new DesktopRuntimeError("Connect online once to load this branch catalog before selling offline.");
    }
    const fetchedAt = catalog.fetchedAt <= inventory.fetchedAt ? catalog.fetchedAt : inventory.fetchedAt;
    return {
      source: "CACHE",
      fetchedAt,
      warning,
      items: projectSellableItems(catalog.items, inventory.items),
    };
  }

  private async signedOut(): Promise<DesktopBootstrapState> {
    this.current = null;
    return { status: "SIGNED_OUT", queue: await this.queue.getState(null) };
  }
}

// ---------------------------------------------------------------------------
// Commerce projection — UI view model derived from catalog + inventory
// ---------------------------------------------------------------------------

/**
 * Project catalog + inventory into a flat list of sellable items for the POS
 * browser. Mirrors mobile's `projectSellableItems`. Only `(itemId, unitCode)`
 * is server-authoritative; the rest is presentation.
 */
export function projectSellableItems(
  catalog: readonly DesktopCatalogItem[],
  inventory: readonly DesktopInventoryItem[],
): DesktopSellableItem[] {
  const inventoryByItem = new Map(inventory.map((item) => [item.id, item]));
  return catalog.flatMap((item) => item.units
    .filter((unit) => item.active && unit.canSell && unit.defaultSalePriceMinor !== null)
    .map((unit) => ({
      key: `${item.id}:${unit.code}`,
      itemId: item.id,
      name: item.name,
      sku: item.sku,
      kind: item.kind,
      unitCode: unit.code,
      unitLabel: unit.label,
      displayPriceMinor: unit.defaultSalePriceMinor!,
      trackStock: item.trackStock,
      stockUnitCode:item.stockUnitCode,
      stockPerSaleUnit:item.trackStock?desktopStockFactor(item,unit.code):null,
      availableStock: item.trackStock ? lastKnownSellableStock(inventoryByItem.get(item.id),item.stockUnitCode) : null,
    })));
}

/**
 * Add a sellable item to a cart. Returns a new cart (immutable). Mirrors
 * mobile's `addCartItem`.
 */
export function addCartItem(
  cart: readonly DesktopCartLine[],
  item: DesktopSellableItem,
): DesktopCartLine[] {
  assertSellable(item);
  const existing = cart.find((line) => line.key === item.key);
  if (!existing) {
    return [...cart, toCartLine(item, 1)];
  }
  return cart.map((line) => line.key === item.key
    ? { ...line, ...toCartLine(item, line.quantity + 1) }
    : line);
}

export function setCartQuantity(
  cart: readonly DesktopCartLine[],
  key: string,
  quantity: number,
): DesktopCartLine[] {
  assertQuantity(quantity);
  if (!cart.some((line) => line.key === key)) throw new Error("Cart line was not found.");
  return cart.map((line) => line.key === key ? { ...line, quantity } : line);
}

export function removeCartLine(cart: readonly DesktopCartLine[], key: string): DesktopCartLine[] {
  return cart.filter((line) => line.key !== key);
}

/**
 * Display-only cart total in minor units. The server is authoritative; this
 * is a UI preview before the SALE_CREATE mutation is applied.
 */
export function displayCartTotalMinor(cart: readonly DesktopCartLine[]): number {
  return cart.reduce((sum, line) => sum + Math.round(line.displayPriceMinor * line.quantity), 0);
}

function toCartLine(item: DesktopSellableItem, quantity: number): DesktopCartLine {
  return {
    key: item.key,
    itemId: item.itemId,
    saleUnitCode: item.unitCode,
    quantity,
    displayName: item.name,
    displaySku: item.sku,
    displayUnitLabel: item.unitLabel,
    displayPriceMinor: item.displayPriceMinor,
  };
}

function assertQuantity(quantity: number): void {
  if (!Number.isFinite(quantity)) throw new Error("Quantity must be a valid finite number.");
  if (quantity <= 0) throw new Error("Quantity must be greater than zero.");
}

function assertSellable(item: DesktopSellableItem): void {
  if (!item.itemId.trim() || !item.unitCode.trim()) {
    throw new Error("Item and sale unit are required.");
  }
  if (!Number.isSafeInteger(item.displayPriceMinor) || item.displayPriceMinor < 0) {
    throw new Error("Display price must be a non-negative integer in minor currency units.");
  }
}
