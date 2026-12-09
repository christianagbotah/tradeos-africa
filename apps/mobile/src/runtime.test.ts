import { describe, expect, it } from "vitest";
import type { SyncPushRequest, SyncResponse } from "@tradeos/client-core/sync-runtime";
import { MobileRuntime } from "./runtime";
import type { MobileBusinessContext, MobileCatalogResponse, MobileInventoryResponse, MobileMe, MobileUser } from "./api-client";
import {verifyTabList,tabSelection} from "./native-bar-tab-model";
import { addCartItem, projectSellableItems } from "./pos-model";
import { AsyncQueueSnapshotStorage, MobilePersistence, type SecureStringStorage, type StringStorage } from "./storage";

class MemoryStorage implements StringStorage, SecureStringStorage {
  readonly values = new Map<string, string>();
  async getItem(key: string) { return this.values.get(key) ?? null; }
  async setItem(key: string, value: string) { this.values.set(key, value); }
  async removeItem(key: string) { this.values.delete(key); }
}

const business1 = "11111111-1111-4111-8111-111111111111";
const branch1 = "22222222-2222-4222-8222-222222222222";
const business2 = "33333333-3333-4333-8333-333333333333";
const branch2 = "44444444-4444-4444-8444-444444444444";
const staleBusiness = "55555555-5555-4555-8555-555555555555";
const staleBranch = "66666666-6666-4666-8666-666666666666";

const user: MobileUser = { id: "user-1", displayName: "Ama Owner", email: "ama@example.com", phoneE164: null };
const session = {
  accessToken: "access",
  refreshToken: "refresh",
  accessExpiresAt: "2026-10-11T00:00:00.000Z",
  refreshExpiresAt: "2026-11-11T00:00:00.000Z",
};

function membership(id: string, businessId: string, businessName: string) {
  return { id, businessId, businessName, businessType: "RETAIL_HARDWARE", businessStatus: "ACTIVE", role: "OWNER", staffId: "staff-1" };
}

const me: MobileMe = {
  user,
  client: { platform: "ANDROID", deviceKey: "mobile-device", appVersion: "0.0.1" },
  memberships: [membership("membership-1", business1, "Ama Shop"), membership("membership-2", business2, "Second Shop")],
};

function context(businessId: string, name: string, branches: MobileBusinessContext["branches"]): MobileBusinessContext {
  return {
    business: { id: businessId, name, businessType: "RETAIL_HARDWARE", countryCode: "GH", currencyCode: "GHS", timezone: "Africa/Accra", status: "ACTIVE" },
    membership: { role: "OWNER", staffId: "staff-1" },
    branches,
  };
}

class FakeApi {
  me: MobileMe = me;
  readonly contexts = new Map<string, MobileBusinessContext>([
    [business1, context(business1, "Ama Shop", [{ id: branch1, name: "Main", code: "MAIN", timezone: "Africa/Accra", active: true }])],
    [business2, context(business2, "Second Shop", [{ id: branch2, name: "Tema", code: "MAIN", timezone: "Africa/Accra", active: true }])],
  ]);
  readonly pushes: SyncPushRequest[] = [];
  catalog: MobileCatalogResponse = { items: [{
    id: "item-1", businessId: business1, sku: "CEM-50", name: "Cement 50kg", kind: "PRODUCT",
    stockUnitCode: "bag", trackStock: true, taxCategory: null, active: true,
    createdAt: "2026-10-10T00:00:00.000Z", updatedAt: "2026-10-10T00:00:00.000Z",
    units: [{ code: "bag", label: "Bag", canPurchase: true, canSell: true, canStock: true, defaultSalePriceMinor: 12000 }], conversions: [],
  }] };
  inventory: MobileInventoryResponse = { items: [{
    id: "item-1", sku: "CEM-50", name: "Cement 50kg", stockUnitCode: "bag", available: 28, quarantine: 0, damaged: 0, waste: 0,
    inventoryValueMinor: 280000, averageStockUnitCostMinor: 10000, latestStockUnitCostMinor: 10000,
  }] };
  commerceError: Error | null = null;
  pushError: Error | null = null;
  rejectNextPush: { code: string; message: string } | null = null;
  omitReceiptEvidence=false;
  catalogCalls = 0;
  inventoryCalls = 0;
  loginCalls = 0;
  logoutCalls = 0;

  async login(): Promise<MobileUser> { this.loginCalls += 1; return user; }
  async getMe(): Promise<MobileMe> { return this.me; }
  async getBusinessContext(businessId: string): Promise<MobileBusinessContext> {
    const value = this.contexts.get(businessId);
    if (!value) throw new Error(`missing context ${businessId}`);
    return value;
  }
  async getCatalog(): Promise<MobileCatalogResponse> {
    this.catalogCalls += 1;
    if (this.commerceError) throw this.commerceError;
    return this.catalog;
  }
  async getInventory(): Promise<MobileInventoryResponse> {
    this.inventoryCalls += 1;
    if (this.commerceError) throw this.commerceError;
    return this.inventory;
  }
  async lookupDeviceReceiptEvidence():Promise<never>{throw Error("No receipt lookup configured in this fixture");}
  async pushForWorkspace(actor:{userId:string;businessId:string;branchId:string},request:SyncPushRequest):Promise<SyncResponse>{
    if(actor.userId!==this.me.user.id||request.mutations.some(m=>m.businessId!==actor.businessId||m.branchId!==actor.branchId))throw Error("Wrong workspace");
    return this.push(request);
  }
  async push(request: SyncPushRequest): Promise<SyncResponse> {
    this.pushes.push(request);
    if (this.pushError) throw this.pushError;
    const rejection = this.rejectNextPush;
    this.rejectNextPush = null;
    return {
      mutationResults: request.mutations.map((mutation) => rejection ? ({
        clientMutationId: mutation.clientMutationId,
        status: "REJECTED" as const,
        serverReceivedAt: "2026-10-10T22:10:00.000Z",
        errorCode: rejection.code,
        errorMessage: rejection.message,
      }) : ({
        clientMutationId: mutation.clientMutationId,
        status: "APPLIED" as const,
        serverReceivedAt: "2026-10-10T22:10:00.000Z",
        ...(mutation.mutationType==="CUSTOMER_PAYMENT_CREATE"&&!this.omitReceiptEvidence?{result:{
          status:"SUCCEEDED",paymentId:"88888888-8888-4888-8888-888888888888",customerId:(mutation.payload as {customerId:string}).customerId,
          amountMinor:(mutation.payload as {amountMinor:number}).amountMinor,balanceMinor:0,
        }}:{}),
      })),
      events: [],
    };
  }
  async logout(): Promise<void> { this.logoutCalls += 1; }
}

function createHarness(api = new FakeApi()) {
  const plain = new MemoryStorage();
  const secure = new MemoryStorage();
  const persistence = new MobilePersistence(plain, secure, () => "77777777-7777-4777-8777-777777777777");
  plain.values.set("tradeos.mobile.device.v1","mobile-77777777-7777-4777-8777-777777777777");
  const queueStorage = new AsyncQueueSnapshotStorage(plain);
  let mutationCounter = 0;
  const runtime = new MobileRuntime({
    api,
    persistence,
    queueStorage,
    now: () => "2026-10-10T22:30:00.000Z",
    createMutationId: () => `retry-${++mutationCounter}`,
  });
  return { api, plain, secure, persistence, queueStorage, runtime };
}

function saleMutation(id: string, businessId: string, branchId: string) {
  return {
    clientId: "mobile-device",
    capturedBy:{userId:user.id,role:"OWNER",staffId:"staff-1"},
    clientMutationId: id,
    businessId,
    branchId,
    mutationType: "SALE_CREATE",
    occurredAt: "2026-10-10T22:00:00.000Z",
    payload: { lines: [] },
  };
}

describe("MobileRuntime bootstrap", () => {
  it("returns SIGNED_OUT without calling tenant APIs when credentials are absent", async () => {
    const { runtime } = createHarness();
    await expect(runtime.bootstrap()).resolves.toMatchObject({ status: "SIGNED_OUT", queue: { pending: 0, blocked: 0, failed: 0 } });
  });

  it("restores an authorized saved business and active branch", async () => {
    const { runtime, persistence } = createHarness();
    await persistence.saveSession(session);
    await persistence.saveWorkspaceSelection({ businessId: business2, branchId: branch2 });

    const state = await runtime.bootstrap();

    expect(state).toMatchObject({ status: "READY", membership: { businessId: business2 }, branch: { id: branch2 }, business: { id: business2 } });
  });

  it("falls back from a stale business and stale/inactive branch to authorized active MAIN", async () => {
    const api = new FakeApi();
    api.contexts.set(business1, context(business1, "Ama Shop", [
      { id: staleBranch, name: "Old", code: "OLD", timezone: "Africa/Accra", active: false },
      { id: branch1, name: "Main", code: "MAIN", timezone: "Africa/Accra", active: true },
    ]));
    const { runtime, persistence } = createHarness(api);
    await persistence.saveSession(session);
    await persistence.saveWorkspaceSelection({ businessId: staleBusiness, branchId: staleBranch });

    const state = await runtime.bootstrap();

    expect(state).toMatchObject({ status: "READY", membership: { businessId: business1 }, branch: { id: branch1 } });
    expect(await persistence.loadWorkspaceSelection()).toEqual({ businessId: business1, branchId: branch1 });
  });

  it("returns NEEDS_BUSINESS when no active business membership remains", async () => {
    const api = new FakeApi();
    api.me = { ...me, memberships: [{ ...membership("membership-disabled", business1, "Closed Shop"), businessStatus: "SUSPENDED" }] };
    const { runtime, persistence } = createHarness(api);
    await persistence.saveSession(session);

    await expect(runtime.bootstrap()).resolves.toMatchObject({ status: "NEEDS_BUSINESS", user });
  });

  it("login delegates authentication then resolves the ready workspace", async () => {
    const { runtime, persistence, api } = createHarness();
    await persistence.saveSession(session);

    const state = await runtime.login("ama@example.com", "password123");

    expect(api.loginCalls).toBe(1);
    expect(state).toMatchObject({ status: "READY", membership: { businessId: business1 } });
  });
});

describe("MobileRuntime durable sync", () => {
  it("preserves owner local rejection evidence offline and when server lookup fails",async()=>{
    const {runtime,persistence,api}=createHarness();
    await persistence.saveSession(session);
    await runtime.bootstrap();
    const deviceKey=await persistence.getOrCreateDeviceKey();
    const original={...saleMutation("review-original",business1,branch1),clientId:deviceKey};
    await runtime.queue.enqueue(original);
    api.rejectNextPush={code:"INSUFFICIENT_STOCK",message:"Private server detail"};
    await runtime.flush(true);
    const preserved=await runtime.queue.getSnapshot();
    const local=await runtime.getHeldReceiptEvidence(false);
    expect(local).toMatchObject({total:1,items:[],serverStatus:"OFFLINE",rejections:[{clientMutationId:"review-original",errorCode:"INSUFFICIENT_STOCK"}]});
    expect(JSON.stringify(local)).not.toContain("Private server detail");
    const unavailable=await runtime.getHeldReceiptEvidence(true);
    expect(unavailable).toEqual({...local,serverStatus:"UNAVAILABLE"});
    expect(await runtime.queue.getSnapshot()).toEqual(preserved);
    expect(api.pushes).toHaveLength(1);
  });

  it("flushes only ready mutations belonging to the active business and no-ops offline", async () => {
    const { runtime, persistence, api } = createHarness();
    await persistence.saveSession(session);
    await runtime.bootstrap();
    await runtime.queue.enqueue(saleMutation("active-1", business1, branch1));
    await runtime.queue.enqueue(saleMutation("other-1", business2, branch2));

    const offline = await runtime.flush(false);
    expect(offline.attempted).toBe(0);
    expect(api.pushes).toHaveLength(0);

    const online = await runtime.flush(true);
    expect(online).toMatchObject({ attempted: 1, applied: 1, pending: 1, blocked: 1 });
    expect(api.pushes).toHaveLength(1);
    expect(api.pushes[0]!.mutations.map((mutation) => mutation.clientMutationId)).toEqual(["active-1"]);
    expect((await runtime.queue.getSnapshot()).pending.map((mutation) => mutation.clientMutationId)).toEqual(["other-1"]);
  });

  it("closes the active runtime when secure session removal fails and permits sign-out retry",async()=>{
    const {runtime,persistence,secure}=createHarness();
    await persistence.saveSession(session);
    await runtime.bootstrap();
    await runtime.queue.enqueue(saleMutation("pending-retry",business1,branch1));
    const remove=secure.removeItem.bind(secure);
    secure.removeItem=async()=>{throw new Error("secure storage unavailable");};
    await expect(runtime.logout()).rejects.toThrow("secure storage unavailable");
    expect(runtime.getCurrentReadyState()).toBeNull();
    expect(await persistence.loadSession()).not.toBeNull();
    secure.removeItem=remove;
    await runtime.logout();
    expect(await persistence.loadSession()).toBeNull();
    expect((await runtime.queue.getSnapshot()).pending.map(m=>m.clientMutationId)).toEqual(["pending-retry"]);
  });

  it("signs out without deleting pending offline queue evidence", async () => {
    const { runtime, persistence, api } = createHarness();
    await persistence.saveSession(session);
    await runtime.bootstrap();
    await runtime.queue.enqueue(saleMutation("pending-sale", business1, branch1));

    await runtime.logout();

    expect(api.logoutCalls).toBe(1);
    expect((await runtime.queue.getSnapshot()).pending.map((mutation) => mutation.clientMutationId)).toEqual(["pending-sale"]);
    expect((await runtime.bootstrap()).status).toBe("SIGNED_OUT");
  });
});

describe("MobileRuntime commerce", () => {
  async function readyHarness(api = new FakeApi()) {
    const harness = createHarness(api);
    await harness.persistence.saveSession(session);
    await harness.runtime.bootstrap();
    return harness;
  }

  it("loads live catalog and inventory together and persists a last-known cache", async () => {
    const { runtime, persistence, api } = await readyHarness();

    const commerce = await runtime.loadCommerce(true);

    expect(commerce).toMatchObject({ source: "LIVE", fetchedAt: "2026-10-10T22:30:00.000Z" });
    expect(commerce.items).toHaveLength(1);
    expect(commerce.items[0]).toMatchObject({ key: "item-1:bag", availableStock: 28, priceMinor: 12000 });
    expect(api.catalogCalls).toBe(1);
    expect(api.inventoryCalls).toBe(1);
    expect(await persistence.loadCatalogCache(business1)).toMatchObject({ fetchedAt: "2026-10-10T22:30:00.000Z" });
    expect(await persistence.loadInventoryCache(business1, branch1)).toMatchObject({ fetchedAt: "2026-10-10T22:30:00.000Z" });
  });

  it("falls back to cached commerce when an online refresh fails", async () => {
    const api = new FakeApi();
    const { runtime } = await readyHarness(api);
    const live = await runtime.loadCommerce(true);
    api.commerceError = new Error("network down");

    const cached = await runtime.loadCommerce(true);

    expect(cached).toMatchObject({ source: "CACHE", fetchedAt: live.fetchedAt });
    expect(cached.warning).toMatch(/last-known/i);
    expect(cached.items).toHaveLength(1);
  });

  it("uses cache only while offline and explains when no cache exists", async () => {
    const first = await readyHarness();
    await first.runtime.loadCommerce(true);
    first.api.catalogCalls = 0;
    first.api.inventoryCalls = 0;
    const cached = await first.runtime.loadCommerce(false);
    expect(cached.source).toBe("CACHE");
    expect(first.api.catalogCalls).toBe(0);
    expect(first.api.inventoryCalls).toBe(0);

    const second = await readyHarness();
    await expect(second.runtime.loadCommerce(false)).rejects.toThrow(/connect.*once|online.*catalog/i);
  });

  it("durably captures an offline sale with a reviewed price expectation but no price override", async () => {
    const { runtime, api } = await readyHarness();
    const commerce = await runtime.loadCommerce(true);
    const cart = addCartItem([], commerce.items[0]!);
    api.pushes.length = 0;

    const result = await runtime.createSale(cart, "CASH", false);

    expect(result).toMatchObject({ outcome: "PENDING", queue: { pending: 1 } });
    expect(api.pushes).toHaveLength(0);
    const snapshot = await runtime.queue.getSnapshot();
    expect(snapshot.pending).toHaveLength(1);
    expect(snapshot.pending[0]).toMatchObject({ businessId: business1, branchId: branch1, mutationType: "SALE_CREATE" });
    expect(JSON.stringify(snapshot.pending[0])).not.toContain('"priceMinor"');
    expect(snapshot.pending[0]?.payload).toMatchObject({lines:[{expectedUnitPriceMinor:12000}]});
    expect(JSON.stringify(snapshot.pending[0])).not.toContain("totalMinor");
  });

  it("flushes an online sale after durable enqueue and reports synchronized", async () => {
    const { runtime, api } = await readyHarness();
    const cart = addCartItem([], projectSellableItems(api.catalog.items, api.inventory.items)[0]!);

    const result = await runtime.createSale(cart, "MOMO", true);

    expect(result).toMatchObject({ outcome: "SYNCED", queue: { pending: 0, failed: 0 } });
    expect(api.pushes).toHaveLength(1);
    expect(api.pushes[0]!.mutations[0]!.payload).toEqual({
      currencyCode: "GHS", paymentMethod: "MOMO", lines: [{ itemId: "item-1", saleUnitCode: "bag", quantity: 1,expectedUnitPriceMinor:12000 }],
    });
  });

  it("returns the exact completed sale ID only when the matching server acknowledgement identifies a completed sale", async () => {
    const saleId="12345678-1234-4123-8123-123456789012";
    for(const [status,totalMinor] of [["COMPLETED",12000],["COMPLETED",undefined],["COMPLETED",-1],["AWAITING_PAYMENT",12000],[null,undefined]] as const){
      const api=new FakeApi();
      const original=api.push.bind(api);
      api.push=async request=>{
        const response=await original(request);
        return {...response,mutationResults:response.mutationResults.map(result=>({...result,...(status?{result:{saleId,status,...(totalMinor===undefined?{}:{totalMinor})}}:{})}))};
      };
      const {runtime}=await readyHarness(api);
      const cart=addCartItem([],projectSellableItems(api.catalog.items,api.inventory.items)[0]!);
      const result=await runtime.createSale(cart,"CASH",true);
      expect(result.outcome).toBe("SYNCED");
      if(status==="COMPLETED"&&totalMinor===12000)expect(result).toMatchObject({completedSaleId:saleId,completedSaleTotalMinor:12000});
      else{expect(Object.hasOwn(result,"completedSaleId")).toBe(false);expect(Object.hasOwn(result,"completedSaleTotalMinor")).toBe(false);}
    }
  });

  it("moves a server-rejected sale to review instead of deleting evidence", async () => {
    const api = new FakeApi();
    api.rejectNextPush = { code: "INSUFFICIENT_STOCK", message: "Stock changed before sync" };
    const { runtime } = await readyHarness(api);
    const cart = addCartItem([], projectSellableItems(api.catalog.items, api.inventory.items)[0]!);

    const result = await runtime.createSale(cart, "CARD", true);

    expect(result).toMatchObject({ outcome: "NEEDS_REVIEW", errorCode: "INSUFFICIENT_STOCK", errorMessage: "Stock changed before sync", queue: { failed: 1 } });
    expect((await runtime.queue.getSnapshot()).failed[0]!.mutation.mutationType).toBe("SALE_CREATE");
  });

  it("keeps a durably captured sale pending when the network fails during flush", async () => {
    const api = new FakeApi();
    api.pushError = new Error("network down");
    const { runtime } = await readyHarness(api);
    const cart = addCartItem([], projectSellableItems(api.catalog.items, api.inventory.items)[0]!);

    const result = await runtime.createSale(cart, "BANK", true);

    expect(result).toMatchObject({ outcome: "PENDING", queue: { pending: 1 } });
    expect((await runtime.queue.getSnapshot()).pending).toHaveLength(1);
  });

  it("requires live tab and customer price evidence, preserves exact queued credit sale through a lost response",async()=>{
    const tabId="88888888-8888-4888-8888-888888888888",customerId="99999999-9999-4999-8999-999999999999",saleId="12345678-1234-4123-8123-123456789012";
    const tab={businessId:business1,branchId:branch1,tabId,customerId,label:"Table 7",currencyCode:"GHS",openedBy:tabId,openedAt:"2026-10-10T00:00:00.000Z",closedBy:null,closedAt:null,closeCommandId:null,closeNote:null,state:"OPEN",originalMinor:0,openMinor:0,sales:[]};
    const response={businessId:business1,branchId:branch1,tabs:[tab],hasMore:false},selection=tabSelection(verifyTabList(response,{businessId:business1,branchId:branch1},"GHS").tabs[0]!);
    class TabApi extends FakeApi{
      async getPosBarTabs(){return response;}
      async getPosPriceQuote(){return {branchId:branch1,customerId,lines:[{itemId:"item-1",unitCode:"bag",quantity:1,unitPriceMinor:12000,lineTotalMinor:12000}],totalMinor:12000};}
      override async push(request:SyncPushRequest):Promise<SyncResponse>{
        this.pushes.push(request);if(this.pushes.length===1)throw Error("Committed response lost");
        return {events:[],mutationResults:request.mutations.map(m=>({clientMutationId:m.clientMutationId,status:"APPLIED" as const,serverReceivedAt:"2026-10-10T22:30:00Z",result:{saleId,barTabId:tabId,status:"COMPLETED",totalMinor:12000}}))};
      }
    }
    const api=new TabApi(),context=api.contexts.get(business1)!;
    api.contexts.set(business1,{...context,business:{...context.business,businessType:"DRINKING_SPOT"}});
    const {runtime}=await readyHarness(api),cart=addCartItem([],projectSellableItems(api.catalog.items,api.inventory.items)[0]!);
    await expect(runtime.createSale(cart,"CASH",false,selection)).rejects.toThrow(/authorized/);
    await expect(runtime.createSale(cart,"CASH",true,{...selection,customerId:tabId})).rejects.toThrow(/no longer available/);
    expect(api.pushes).toHaveLength(0);
    const result=await runtime.createSale(cart,"CASH",true,selection);expect(result.outcome).toBe("PENDING");
    const original=(await runtime.queue.getSnapshot()).pending[0]!;
    expect(original.payload).toMatchObject({barTabId:tabId,customerId,paymentMethod:"CUSTOMER_CREDIT"});
    await expect(runtime.createSale(cart,"CASH",true,selection)).rejects.toThrow(/earlier tab sale/);
    await expect(runtime.createSale(cart,"CASH",false)).rejects.toThrow(/earlier tab sale/);
    await runtime.flush(true);expect(api.pushes[1]!.mutations[0]).toEqual(api.pushes[0]!.mutations[0]);
    expect((await runtime.queue.getSnapshot()).pending).toHaveLength(0);
    expect(runtime.queue.getCompletedSale(result.clientMutationId,business1,branch1)).toEqual({saleId,totalMinor:12000});
  });

  it("blocks checkout for roles that are not sale-capable before queueing", async () => {
    const api = new FakeApi();
    api.me = { ...me, memberships: [{ ...membership("viewer-membership", business1, "Ama Shop"), role: "VIEWER" }] };
    const current=api.contexts.get(business1)!;
    api.contexts.set(business1,{...current,membership:{role:"VIEWER",staffId:"staff-1"}});
    const { runtime } = await readyHarness(api);
    const cart = addCartItem([], projectSellableItems(api.catalog.items, api.inventory.items)[0]!);

    await expect(runtime.createSale(cart, "OTHER", false)).rejects.toThrow(/permission|role/i);
    expect((await runtime.queue.getSnapshot()).pending).toHaveLength(0);
  });
});

describe("native POS attendant owned cash shift",()=>{
  const status={
    operatingDay:{id:"77777777-7777-4777-8777-777777777777",status:"OPEN" as const,
      openedAt:"2026-10-10T08:00:00Z"},
    shift:null,
    openShiftCount:0,
  };
  function attendantApi(){
    const api=new FakeApi();
    api.me={...me,memberships:[{...membership("attendant",business1,"Ama Shop"),
      role:"POS_ATTENDANT",staffId:"own-staff"}]};
    const current=api.contexts.get(business1)!;
    api.contexts.set(business1,{...current,membership:{role:"POS_ATTENDANT",staffId:"own-staff"}});
    return api;
  }
  it("persists opening cash in the native queue and requires server APPLIED acknowledgement",async()=>{
    const api=attendantApi();
    const {runtime,persistence}=createHarness(api);
    await persistence.saveSession(session);
    await runtime.bootstrap();
    const result=await runtime.recordOwnCashShift(status,1250,"Starting change",true);
    expect(result).toMatchObject({closed:false});
    expect(api.pushes).toHaveLength(1);
    expect(api.pushes[0]!.mutations[0]).toMatchObject({
      businessId:business1,branchId:branch1,
      mutationType:"SHIFT_OPEN_CREATE",
      payload:{dayId:status.operatingDay.id,note:"Starting change",
        openingBalances:[{method:"CASH",countedMinor:1250}]},
    });
    expect((await runtime.queue.getSnapshot()).pending).toHaveLength(0);
  });
  it("closes an own shift with a cash count and verified zero other methods",async()=>{
    const api=attendantApi();
    const {runtime,persistence}=createHarness(api);
    await persistence.saveSession(session);await runtime.bootstrap();
    const result=await runtime.recordOwnCashShift({...status,shift:{
      id:"88888888-8888-4888-8888-888888888888",status:"OPEN",
      openedAt:"2026-10-10T09:00:00Z",balances:[{
        method:"CASH" as const,openingCountedMinor:2500,
        expectedClosingMinor:5000,movementMinor:2500,
      }],
    }},4900,"Cash short",true);
    expect(result.closed).toBe(true);
    expect(api.pushes[0]!.mutations[0]!.payload).toMatchObject({
      shiftId:"88888888-8888-4888-8888-888888888888",
      closingBalances:[
        {method:"CASH",countedMinor:4900},
        {method:"MOMO",countedMinor:0},
        {method:"CARD",countedMinor:0},
        {method:"BANK",countedMinor:0},
        {method:"OTHER",countedMinor:0},
      ],
    });
  });
  it("never posts from another role, offline or without a valid count",async()=>{
    const api=attendantApi();
    const {runtime,persistence}=createHarness(api);
    await persistence.saveSession(session);await runtime.bootstrap();
    await expect(runtime.recordOwnCashShift(status,100,"",false)).rejects.toThrow(/online/i);
    await expect(runtime.recordOwnCashShift(status,-1,"",true)).rejects.toThrow(/cash amount/i);
    await expect(runtime.recordOwnCashShift({...status,operatingDay:null},100,"",true))
      .rejects.toThrow(/supervisor/i);
    expect(api.pushes).toHaveLength(0);
    const ownerApi=new FakeApi(),owner=createHarness(ownerApi);
    await owner.persistence.saveSession(session);await owner.runtime.bootstrap();
    await expect(owner.runtime.recordOwnCashShift(status,100,"",true))
      .rejects.toThrow(/POS attendants/i);
    expect(ownerApi.pushes).toHaveLength(0);
  });
  it("retains the same mutation ID when network is uncertain, never claims a close",async()=>{
    const api=attendantApi();api.pushError=new Error("Disconnected mid-send");
    const {runtime,persistence}=createHarness(api);
    await persistence.saveSession(session);await runtime.bootstrap();
    await expect(runtime.recordOwnCashShift(status,100,"",true))
      .rejects.toThrow(/NOT confirmed/);
    const before=await runtime.queue.getSnapshot();
    expect(before.pending).toHaveLength(1);
    const originalId=before.pending[0]!.clientMutationId;
    api.pushError=null;
    await runtime.flush(true);
    expect(api.pushes[1]!.mutations[0]!.clientMutationId).toBe(originalId);
    expect((await runtime.queue.getSnapshot()).pending).toHaveLength(0);
  });
  it("retains rejected shift evidence in the review queue instead of reporting success",async()=>{
    const api=attendantApi();api.rejectNextPush={
      code:"SHIFT_NOT_OPEN",message:"The shift has already closed",
    };
    const {runtime,persistence}=createHarness(api);
    await persistence.saveSession(session);await runtime.bootstrap();
    await expect(runtime.recordOwnCashShift(status,100,"",true))
      .rejects.toThrow(/rejected/);
    expect((await runtime.queue.getSnapshot()).failed).toHaveLength(1);
    expect((await runtime.queue.getSnapshot()).pending).toHaveLength(0);
  });
});

describe("native customer receipts",()=>{
  const receipt={customerId:"99999999-9999-4999-8999-999999999999",moneyAccountId:"account-1",method:"CASH" as const,amountMinor:1230};
  it("submits canonical customer payment with selected branch and account",async()=>{
    const {runtime,persistence,api}=createHarness();
    await persistence.saveSession(session);await runtime.bootstrap();
    expect(await runtime.recordCustomerReceipt(receipt,true)).toBe("SYNCED");
    expect(api.pushes[0]?.mutations[0]).toMatchObject({businessId:business1,branchId:branch1,mutationType:"CUSTOMER_PAYMENT_CREATE",payload:receipt});
  });
  it("keeps the original receipt when an applied response lacks financial evidence",async()=>{
    const {runtime,persistence,api}=createHarness();
    await persistence.saveSession(session);await runtime.bootstrap();api.omitReceiptEvidence=true;
    expect(await runtime.recordCustomerReceipt(receipt,true)).toBe("PENDING");
    const first=(await runtime.queue.getSnapshot()).pending[0]!;
    await expect(runtime.recordCustomerReceipt(receipt,true)).rejects.toThrow("pending or rejected");
    api.omitReceiptEvidence=false;await runtime.flush(true);
    expect(api.pushes.at(-1)?.mutations[0]?.clientMutationId).toBe(first.clientMutationId);
    expect((await runtime.queue.getSnapshot()).pending).toHaveLength(0);
  });
  it("retains original mutation and blocks duplicate after connection loss",async()=>{
    const {runtime,persistence,api}=createHarness();
    await persistence.saveSession(session);await runtime.bootstrap();api.pushError=new Error("lost response");
    expect(await runtime.recordCustomerReceipt(receipt,true)).toBe("PENDING");
    const snapshot=await runtime.queue.getSnapshot();
    await expect(runtime.recordCustomerReceipt(receipt,true)).rejects.toThrow("pending or rejected");
    expect((await runtime.queue.getSnapshot()).pending).toEqual(snapshot.pending);
  });
  it("rejects another receipt after a server rejection and disallows offline capture",async()=>{
    const {runtime,persistence,api}=createHarness();
    await persistence.saveSession(session);await runtime.bootstrap();
    await expect(runtime.recordCustomerReceipt(receipt,false)).rejects.toThrow();
    api.rejectNextPush={code:"TEST",message:"Rejected"};
    expect(await runtime.recordCustomerReceipt(receipt,true)).toBe("NEEDS_REVIEW");
    await expect(runtime.recordCustomerReceipt(receipt,true)).rejects.toThrow("pending or rejected");
  });
});

describe("workspace switching",()=>{
  it("persists only authorized active business and branch and preserves other queued records",async()=>{
    const {runtime,persistence}=createHarness();
    await persistence.saveSession(session);
    await runtime.bootstrap();
    await runtime.queue.enqueue(saleMutation("other-business",business2,branch2));
    const state=await runtime.switchWorkspace(business2,branch2);
    expect(state).toMatchObject({business:{id:business2},branch:{id:branch2},queue:{pending:1}});
    expect(await persistence.loadWorkspaceSelection()).toEqual({businessId:business2,branchId:branch2});
    expect((await runtime.queue.getSnapshot()).pending).toMatchObject([{businessId:business2,branchId:branch2,clientMutationId:"other-business"}]);
  });
  it("rejects a foreign branch, lost membership and unresolved current pending sales",async()=>{
    const {runtime,persistence,api}=createHarness();
    await persistence.saveSession(session);await runtime.bootstrap();
    await expect(runtime.switchWorkspace(business2,branch1)).rejects.toThrow();
    api.me={...me,memberships:[me.memberships[0]!]};
    await expect(runtime.switchWorkspace(business2,branch2)).rejects.toThrow();
    api.me=me;
    await runtime.queue.enqueue(saleMutation("current-business",business1,branch1));
    await expect(runtime.switchWorkspace(business2,branch2)).rejects.toThrow("Sync pending");
    expect(await persistence.loadWorkspaceSelection()).toEqual({businessId:business1,branchId:branch1});
    expect((await runtime.queue.getSnapshot()).pending[0]?.clientMutationId).toBe("current-business");
  });
});

it("flushes only the current branch and blocks identity transitions during synchronization",async()=>{
 const {runtime,persistence,api}=createHarness();
 api.contexts.set(business1,context(business1,"Ama Shop",[{id:branch1,name:"Main",code:"MAIN",timezone:"Africa/Accra",active:true},{id:staleBranch,name:"Second",code:"SECOND",timezone:"Africa/Accra",active:true}]));
 await persistence.saveSession(session);await runtime.bootstrap();
 await runtime.queue.enqueue(saleMutation("first",business1,branch1));
 await runtime.queue.enqueue(saleMutation("second",business1,staleBranch));
 let release!:()=>void,entered!:()=>void;
 const started=new Promise<void>(resolve=>{entered=resolve;});
 const blocked=new Promise<void>(resolve=>{release=resolve;});
 const original=api.push.bind(api);api.push=async req=>{entered();await blocked;return original(req);};
 const flush=runtime.flush(true);await started;
 await expect(runtime.bootstrap()).rejects.toThrow(/wait/i);
 await expect(runtime.login("test","test")).rejects.toThrow(/wait/i);
 await expect(runtime.logout()).rejects.toThrow(/wait/i);
 release();await expect(flush).resolves.toMatchObject({applied:1,pending:1,blocked:1});
 expect(api.pushes[0]?.mutations.map(m=>m.clientMutationId)).toEqual(["first"]);
 expect(await runtime.getCurrentBranchPendingCount()).toBe(0);
 await runtime.switchWorkspace(business1,staleBranch);
 expect((await runtime.queue.getSnapshot()).pending.map(m=>m.clientMutationId)).toEqual(["second"]);
});

it("fails closed if a business context no longer matches the verified membership",async()=>{
 const {runtime,persistence,api}=createHarness();
 await persistence.saveSession(session);await runtime.bootstrap();
 const current=api.contexts.get(business1)!;
 api.contexts.set(business1,{...current,membership:{role:"CASHIER",staffId:"another-staff"}});
 await expect(runtime.bootstrap()).rejects.toThrow(/membership or session changed/i);
 expect(runtime.getCurrentReadyState()).toBeNull();
 expect(api.pushes).toHaveLength(0);
});

it("rejects refreshed insufficient stock before writing an offline mutation",async()=>{
 const {runtime,api,persistence}=createHarness();
 await persistence.saveSession(session);await runtime.bootstrap();
 const cart=addCartItem([],projectSellableItems(api.catalog.items,api.inventory.items)[0]!);
 api.inventory.items[0]!.available=0;
 await expect(runtime.createSale(cart,"CASH",true)).rejects.toThrow(/only 0/);
 expect((await runtime.queue.getSnapshot()).pending).toHaveLength(0);
 expect(api.pushes).toHaveLength(0);
});
