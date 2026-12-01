import { describe, expect, it } from "vitest";
import { MobileApiClient, SessionExpiredError } from "./api-client";
import { MobilePersistence, type SecureStringStorage, type StringStorage } from "./storage";

class MemoryStorage implements StringStorage, SecureStringStorage {
  readonly values = new Map<string, string>();
  async getItem(key: string) { return this.values.get(key) ?? null; }
  async setItem(key: string, value: string) { this.values.set(key, value); }
  async removeItem(key: string) { this.values.delete(key); }
}

const oldSession = {
  accessToken: "access-old",
  refreshToken: "refresh-old",
  accessExpiresAt: "2026-10-10T23:00:00.000Z",
  refreshExpiresAt: "2026-11-10T23:00:00.000Z",
};
const newSession = {
  accessToken: "access-new",
  refreshToken: "refresh-new",
  accessExpiresAt: "2026-10-11T00:00:00.000Z",
  refreshExpiresAt: "2026-11-11T00:00:00.000Z",
};
const mePayload = {
  user: { id: "user-1", displayName: "Ama Owner", email: "ama@example.com", phoneE164: null },
  client: { platform: "ANDROID", deviceKey: "mobile-device", appVersion: "0.0.1" },
  memberships: [{ id: "membership-1", businessId: "11111111-1111-4111-8111-111111111111", businessName: "Ama Shop", businessType: "RETAIL_HARDWARE", businessStatus: "ACTIVE", role: "OWNER", staffId: "staff-1" }],
};

function harness(fetchImpl: typeof fetch) {
  const plain = new MemoryStorage();
  const secure = new MemoryStorage();
  const persistence = new MobilePersistence(plain, secure, () => "11111111-1111-4111-8111-111111111111");
  const client = new MobileApiClient({
    baseUrl: "https://tradeos.example/api/mobile",
    persistence,
    fetchImpl,
    platform: "ANDROID",
    appVersion: "0.0.1",
  });
  return { client, persistence, plain, secure };
}

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
}

describe("Public marketplace discovery",()=>{
 it("never sends a merchant bearer token or cookies and works without a merchant account",async()=>{
  const seen:string[]=[];
  const {client,persistence}=harness((async(input,init)=>{
    seen.push(String(input));
    expect(new Headers(init?.headers).has("authorization")).toBe(false);
    expect(init?.credentials).toBe("omit");
    return jsonResponse(String(input).includes("?")?{storefronts:[],nextCursor:null}:{storefront:{id:"public-id"},units:[],availability:"CONFIRM_WITH_VENDOR",orderingEnabled:false});
  }) as typeof fetch);
  await expect(client.searchPublicStorefronts({locality:"Adenta",search:"Waakye"})).resolves.toEqual({storefronts:[],nextCursor:null});
  await persistence.saveSession(oldSession);
  await expect(client.getPublicStorefront("public-id")).resolves.toMatchObject({orderingEnabled:false});
  expect(seen[0]).toContain("locality=Adenta");expect(seen[1]).toContain("/storefronts/public-id");
  expect(await persistence.loadSession()).toEqual(oldSession);
 });
});

describe("Native customer pickup account isolation",()=>{
 it("uses the verified current account for requests without changing merchant credentials",async()=>{
  const seen:string[]=[];
  const {client,persistence}=harness((async(input,init)=>{
   const url=String(input);seen.push(url);
   if(url.endsWith("/v1/marketplace/pickup-capabilities")){
    expect(new Headers(init?.headers).has("authorization")).toBe(false);
    return jsonResponse({pickupRequestsEnabled:true});
   }
   expect(new Headers(init?.headers).get("authorization")).toBe("Bearer access-old");
   if(url.endsWith("/v1/me"))return jsonResponse(mePayload);
   return jsonResponse({requests:[]});
  }) as typeof fetch);
  await persistence.saveSession(oldSession);
  expect(await client.pickupCapabilities()).toEqual({pickupRequestsEnabled:true});
  await expect(client.listPickupRequests("user-1")).resolves.toEqual({requests:[]});
  await expect(client.listPickupRequests("another-user")).rejects.toBeInstanceOf(SessionExpiredError);
  expect(seen.filter(x=>x.endsWith("/v1/marketplace/pickup-requests"))).toHaveLength(1);
  expect(await persistence.loadSession()).toEqual(oldSession);
 });
 it("does not replay against another account if the session changes during verification",async()=>{
  const seen:string[]=[];
  const {client,persistence}=harness((async(input)=>{
   const url=String(input);seen.push(url);
   if(url.endsWith("/v1/me")){
    await persistence.saveSession(newSession);
    return jsonResponse(mePayload);
   }
   throw Error("Changed-account request must not be sent");
  }) as typeof fetch);
  await persistence.saveSession(oldSession);
  await expect(client.listPickupRequests("user-1")).rejects.toBeInstanceOf(SessionExpiredError);
  expect(seen).toHaveLength(1);
  expect(await persistence.loadSession()).toEqual(newSession);
 });
 it("does not retry a submitted request under a refreshed identity after 401",async()=>{
  const seen:string[]=[];
  const {client,persistence}=harness((async(input)=>{
   const url=String(input);seen.push(url);
   if(url.endsWith("/v1/me"))return jsonResponse(mePayload);
   return jsonResponse({error:"ACCESS_REJECTED"},401);
  }) as typeof fetch);
  await persistence.saveSession(oldSession);
  const draft={storefrontId:"store",clientRequestId:"retry-key",currencyCode:"GHS",lines:[{unitId:"unit",quantity:2,expectedPriceMinor:1000}]};
  await expect(client.submitPickupRequest("user-1",draft)).rejects.toBeInstanceOf(SessionExpiredError);
  expect(seen).toHaveLength(2);
  expect(await persistence.loadSession()).toEqual(oldSession);
 });
});

describe("MobileApiClient authentication", () => {
  it("logs in with stable device identity and persists the returned session securely", async () => {
    let body: Record<string, unknown> | null = null;
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe("https://tradeos.example/api/mobile/v1/auth/login");
      expect(init?.method).toBe("POST");
      body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return jsonResponse({ user: mePayload.user, session: oldSession });
    }) as typeof fetch;
    const { client, persistence } = harness(fetchImpl);

    const user = await client.login("ama@example.com", "password123");

    expect(user).toEqual(mePayload.user);
    expect(body).toEqual({
      identifier: "ama@example.com",
      password: "password123",
      platform: "ANDROID",
      deviceKey: "mobile-11111111-1111-4111-8111-111111111111",
      appVersion: "0.0.1",
    });
    expect(await persistence.loadSession()).toEqual(oldSession);
  });

  it("sends the bearer token on authenticated reads", async () => {
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe("https://tradeos.example/api/mobile/v1/me");
      expect((init?.headers as Record<string, string>).authorization).toBe("Bearer access-old");
      return jsonResponse(mePayload);
    }) as typeof fetch;
    const { client, persistence } = harness(fetchImpl);
    await persistence.saveSession(oldSession);

    await expect(client.getMe()).resolves.toEqual(mePayload);
  });

  it("refreshes once after a 401, persists rotation, and retries with the new access token", async () => {
    const seen: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const auth = (init?.headers as Record<string, string> | undefined)?.authorization ?? "none";
      seen.push(`${url}:${auth}`);
      if (url.endsWith("/v1/auth/refresh")) return jsonResponse({ session: newSession });
      if (auth === "Bearer access-old") return jsonResponse({ error: "AUTH_REQUIRED" }, 401);
      return jsonResponse(mePayload);
    }) as typeof fetch;
    const { client, persistence } = harness(fetchImpl);
    await persistence.saveSession(oldSession);

    await expect(client.getMe()).resolves.toEqual(mePayload);

    expect(seen).toEqual([
      "https://tradeos.example/api/mobile/v1/me:Bearer access-old",
      "https://tradeos.example/api/mobile/v1/auth/refresh:none",
      "https://tradeos.example/api/mobile/v1/me:Bearer access-new",
    ]);
    expect(await persistence.loadSession()).toEqual(newSession);
  });

  it("coalesces concurrent unauthorized requests into one refresh-token rotation", async () => {
    let refreshCalls = 0;
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const auth = (init?.headers as Record<string, string> | undefined)?.authorization;
      if (url.endsWith("/v1/auth/refresh")) {
        refreshCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 5));
        return jsonResponse({ session: newSession });
      }
      if (auth === "Bearer access-old") return jsonResponse({ error: "AUTH_REQUIRED" }, 401);
      return jsonResponse(mePayload);
    }) as typeof fetch;
    const { client, persistence } = harness(fetchImpl);
    await persistence.saveSession(oldSession);

    const [first, second] = await Promise.all([client.getMe(), client.getMe()]);

    expect(first).toEqual(mePayload);
    expect(second).toEqual(mePayload);
    expect(refreshCalls).toBe(1);
  });

  it("clears local credentials when refresh fails", async () => {
    const fetchImpl = (async (input: RequestInfo | URL) => {
      if (String(input).endsWith("/v1/auth/refresh")) return jsonResponse({ error: "SESSION_EXPIRED", message: "Expired" }, 401);
      return jsonResponse({ error: "AUTH_REQUIRED" }, 401);
    }) as typeof fetch;
    const { client, persistence } = harness(fetchImpl);
    await persistence.saveSession(oldSession);

    await expect(client.getMe()).rejects.toBeInstanceOf(SessionExpiredError);
    expect(await persistence.loadSession()).toBeNull();
  });

  it("always clears local credentials when remote logout is unreachable", async () => {
    const fetchImpl = (async () => { throw new Error("network down"); }) as typeof fetch;
    const { client, persistence } = harness(fetchImpl);
    await persistence.saveSession(oldSession);

    await expect(client.logout()).resolves.toBeUndefined();
    expect(await persistence.loadSession()).toBeNull();
  });
});

describe("MobileApiClient sync transport", () => {
  it("posts the canonical sync envelope with bearer authorization", async () => {
    const request = { mutations: [{
      clientId: "mobile-device",
      clientMutationId: "mutation-1",
      businessId: "11111111-1111-4111-8111-111111111111",
      branchId: "22222222-2222-4222-8222-222222222222",
      mutationType: "SALE_CREATE",
      occurredAt: "2026-10-10T22:00:00.000Z",
      payload: { lines: [] },
    }] };
    const expected = { mutationResults: [{ clientMutationId: "mutation-1", status: "APPLIED", serverReceivedAt: "2026-10-10T22:01:00.000Z" }], events: [] };
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe("https://tradeos.example/api/mobile/v1/sync");
      expect(init?.method).toBe("POST");
      expect((init?.headers as Record<string, string>).authorization).toBe("Bearer access-old");
      expect(JSON.parse(String(init?.body))).toEqual(request);
      return jsonResponse(expected);
    }) as typeof fetch;
    const { client, persistence } = harness(fetchImpl);
    await persistence.saveSession(oldSession);

    await expect(client.push(request)).resolves.toEqual(expected);
  });
});
describe("MobileApiClient commerce reads", () => {
  it("loads the authorized business catalog through the native gateway", async () => {
    const expected = { items: [{
      id: "item-1",
      businessId: "11111111-1111-4111-8111-111111111111",
      sku: "CEM-50",
      name: "Cement 50kg",
      kind: "PRODUCT",
      stockUnitCode: "bag",
      trackStock: true,
      taxCategory: null,
      active: true,
      createdAt: "2026-10-10T00:00:00.000Z",
      updatedAt: "2026-10-10T00:00:00.000Z",
      units: [{ code: "bag", label: "Bag", canPurchase: true, canSell: true, canStock: true, defaultSalePriceMinor: 12000 }],
      conversions: [],
    }] };
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe("https://tradeos.example/api/mobile/v1/catalog/items?businessId=11111111-1111-4111-8111-111111111111");
      expect(init?.method).toBe("GET");
      expect((init?.headers as Record<string, string>).authorization).toBe("Bearer access-old");
      return jsonResponse(expected);
    }) as typeof fetch;
    const { client, persistence } = harness(fetchImpl);
    await persistence.saveSession(oldSession);

    await expect(client.getCatalog("11111111-1111-4111-8111-111111111111")).resolves.toEqual(expected);
  });

  it("loads branch inventory and safely encodes an optional search query", async () => {
    const expected = { items: [{
      id: "item-1", sku: "CEM-50", name: "Cement 50kg", stockUnitCode: "bag",
      available: 28, quarantine: 1, damaged: 0, waste: 0,
      inventoryValueMinor: 280000, averageStockUnitCostMinor: 10000, latestStockUnitCostMinor: 10000,
    }] };
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe("https://tradeos.example/api/mobile/v1/inventory?businessId=11111111-1111-4111-8111-111111111111&branchId=22222222-2222-4222-8222-222222222222&query=cement+%26+blocks");
      expect(init?.method).toBe("GET");
      expect((init?.headers as Record<string, string>).authorization).toBe("Bearer access-old");
      return jsonResponse(expected);
    }) as typeof fetch;
    const { client, persistence } = harness(fetchImpl);
    await persistence.saveSession(oldSession);

    await expect(client.getInventory(
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222",
      "cement & blocks",
    )).resolves.toEqual(expected);
  });
});

describe("native POS attendant restricted shift-status API",()=>{
  it("reads only authenticated branch-scoped current status",async()=>{
    const businessId="11111111-1111-4111-8111-111111111111";
    const branchId="22222222-2222-4222-8222-222222222222";
    const fixture={operatingDay:null,shift:null,openShiftCount:0};
    const fetchImpl=(async(input:RequestInfo|URL,init?:RequestInit)=>{
      expect(String(input)).toBe(
        "https://tradeos.example/api/mobile/v1/operations/current?businessId="+
        businessId+"&branchId="+branchId);
      expect(init?.method).toBe("GET");
      expect((init?.headers as Record<string,string>).authorization).toBe("Bearer access-old");
      return jsonResponse(fixture);
    }) as typeof fetch;
    const {client,persistence}=harness(fetchImpl);
    await persistence.saveSession(oldSession);
    await expect(client.getOwnCashShift(businessId,branchId)).resolves.toEqual(fixture);
  });
  it("does not return simulated status if branch access is revoked",async()=>{
    const fetchImpl=(async()=>jsonResponse({
      error:"BRANCH_SCOPE_DENIED",message:"Not assigned to this branch",
    },403)) as typeof fetch;
    const {client,persistence}=harness(fetchImpl);
    await persistence.saveSession(oldSession);
    await expect(client.getOwnCashShift("x","y")).rejects.toMatchObject({
      statusCode:403,code:"BRANCH_SCOPE_DENIED",
    });
  });
});


describe("native delivery roster owner mutation",()=>{
 const body={expectedRevision:0,vehicleType:"MOTORBIKE" as const,serviceArea:"Madina",enabled:true};
 it("pins staff reads and roster saves to the verified account and scoped endpoint",async()=>{
  const calls:string[]=[];
  const {client,persistence}=harness((async(input,init)=>{
   const url=String(input);calls.push(url);
   expect(new Headers(init?.headers).get("authorization")).toBe("Bearer access-old");
   if(url.endsWith("/v1/me"))return jsonResponse(mePayload);
   if(url.endsWith("/v1/staff?businessId=business"))return jsonResponse({staff:[]});
   expect(url).toContain("/v1/marketplace/delivery/roster/staff%2Fid?businessId=business&branchId=branch");
   expect(init?.method).toBe("PUT");expect(JSON.parse(String(init?.body))).toEqual(body);
   return jsonResponse({rider:{staffId:"staff/id",revision:1},dispatchEnabled:false});
  }) as typeof fetch);
  await persistence.saveSession(oldSession);
  await expect(client.deliveryStaff("user-1","business")).resolves.toEqual({staff:[]});
  await expect(client.saveDeliveryRider("user-1","business","branch","staff/id",body)).resolves.toMatchObject({rider:{revision:1}});
  expect(calls).toHaveLength(4);
 });
 it("does not send a rider save after the active session changes during identity verification",async()=>{
  const {client,persistence}=harness((async(input)=>{
   expect(String(input)).toMatch(/\/v1\/me$/);
   await persistence.saveSession(newSession);return jsonResponse(mePayload);
  }) as typeof fetch);
  await persistence.saveSession(oldSession);
  await expect(client.saveDeliveryRider("user-1","business","branch","staff",body)).rejects.toBeInstanceOf(SessionExpiredError);
 });
});


describe("native delivery quote account binding",()=>{
 it("uses exact buyer reference and branch-scoped merchant decision with verified identity",async()=>{
  const seen:string[]=[];
  const {client,persistence}=harness((async(input,init)=>{
   const url=String(input);seen.push(url);expect(new Headers(init?.headers).get("authorization")).toBe("Bearer access-old");
   if(url.endsWith("/v1/me"))return jsonResponse(mePayload);
   if(url.includes("/by-client-request/"))return jsonResponse({quote:null,clientRequestId:"ref/id"});
   expect(url).toContain("/v1/marketplace/merchant/delivery-quotes/order%2Fid/decision?businessId=business&branchId=branch");
   expect(init?.method).toBe("POST");expect(JSON.parse(String(init?.body))).toEqual({expectedRevision:1,decision:"QUOTED",deliveryMinor:1250});
   return jsonResponse({quote:{id:"order/id"}});
  }) as typeof fetch);
  await persistence.saveSession(oldSession);
  await expect(client.recoverDeliveryQuote("user-1","ref/id")).resolves.toEqual({quote:null,clientRequestId:"ref/id"});
  expect(seen[1]).toContain("/by-client-request/ref%2Fid");
  await expect(client.decideMerchantDeliveryQuote("user-1","business","branch","order/id",{expectedRevision:1,decision:"QUOTED",deliveryMinor:1250})).resolves.toMatchObject({quote:{id:"order/id"}});
  expect(seen).toHaveLength(4);
 });
 it("rejects a changed session before any quote request is sent",async()=>{
  const {client,persistence}=harness((async(input)=>{expect(String(input)).toMatch(/\/v1\/me$/);await persistence.saveSession(newSession);return jsonResponse(mePayload);}) as typeof fetch);
  await persistence.saveSession(oldSession);
  await expect(client.recoverDeliveryQuote("user-1","ref")).rejects.toBeInstanceOf(SessionExpiredError);
 });
});

describe("native delivery order account binding",()=>{
 const body={quoteId:"quote",expectedQuoteRevision:2,clientRequestId:"ref",currencyCode:"GHS",expectedEstimateMinor:2500,confirmEstimateAndTemporaryHold:true as const};
 it("pins order submission, recovery and merchant decline to current account and explicit scope",async()=>{
  const seen:string[]=[];
  const {client,persistence}=harness((async(input,init)=>{
   const url=String(input);seen.push(url);expect(new Headers(init?.headers).get("authorization")).toBe("Bearer access-old");
   if(url.endsWith("/v1/me"))return jsonResponse(mePayload);
   if(url.includes("/by-client-request/"))return jsonResponse({order:null,clientRequestId:"ref/id"});
   if(url.endsWith("/v1/marketplace/delivery-order-requests")){expect(init?.method).toBe("POST");expect(JSON.parse(String(init?.body))).toEqual(body);return jsonResponse({order:{id:"order/id"}});}
   expect(url).toContain("/v1/marketplace/merchant/delivery-order-requests/order%2Fid/decline?businessId=business&branchId=branch");expect(init?.method).toBe("POST");expect(JSON.parse(String(init?.body))).toEqual({expectedRevision:1});return jsonResponse({order:{id:"order/id",state:"DECLINED"}});
  }) as typeof fetch);
  await persistence.saveSession(oldSession);
  await expect(client.submitDeliveryOrder("user-1",body)).resolves.toMatchObject({order:{id:"order/id"}});
  await expect(client.recoverDeliveryOrder("user-1","ref/id")).resolves.toEqual({order:null,clientRequestId:"ref/id"});
  expect(seen[3]).toContain("/by-client-request/ref%2Fid");
  await expect(client.declineMerchantDeliveryOrder("user-1","business","branch","order/id",1)).resolves.toMatchObject({order:{state:"DECLINED"}});
  expect(seen).toHaveLength(6);
 });
 it("rejects changed identity before sending any delivery order mutation",async()=>{
  const {client,persistence}=harness((async(input)=>{expect(String(input)).toMatch(/\/v1\/me$/);await persistence.saveSession(newSession);return jsonResponse(mePayload);}) as typeof fetch);
  await persistence.saveSession(oldSession);
  await expect(client.submitDeliveryOrder("user-1",body)).rejects.toBeInstanceOf(SessionExpiredError);
 });
});

describe("Native commercial email exact session",()=>{
 it("pins all calls to the verified staff account and never replays a 401",async()=>{
  const seen:string[]=[];
  const {client,persistence}=harness((async(input,init)=>{
   const path=String(input);seen.push(path);
   expect(new Headers(init?.headers).get("authorization")).toBe("Bearer access-old");
   if(path.endsWith("/v1/me"))return jsonResponse(mePayload);
   if(init?.method==="GET")return jsonResponse({deliveries:[],senderReady:true,deliveryConfirmed:false});
   expect(JSON.parse(String(init?.body))).toMatchObject({recipientConfirmed:true,consentConfirmed:true,pdfSha256:"a".repeat(64)});
   return jsonResponse({error:"AUTH_REQUIRED"},401);
  }) as typeof fetch);
  await persistence.saveSession(oldSession);
  const session=await client.openCommercialEmailSession("user-1",mePayload.memberships[0]!.businessId,"branch","document");
  expect((await session.list()).deliveries).toEqual([]);
  await expect(session.authorize("delivery","buyer@example.test","a".repeat(64))).rejects.toBeInstanceOf(SessionExpiredError);
  expect(seen).toHaveLength(3);
  expect(await persistence.loadSession()).toEqual(oldSession);
 });
 it("rejects another identity before dispatching a request",async()=>{
  let calls=0;const {client,persistence}=harness((async()=>{calls++;return jsonResponse(mePayload);}) as typeof fetch);
  await persistence.saveSession(oldSession);
  await expect(client.openCommercialEmailSession("wrong",mePayload.memberships[0]!.businessId,"branch","document")).rejects.toBeInstanceOf(SessionExpiredError);
  const session=await client.openCommercialEmailSession("user-1",mePayload.memberships[0]!.businessId,"branch","document");
  await persistence.saveSession(newSession);
  await expect(session.cancel("delivery")).rejects.toBeInstanceOf(SessionExpiredError);
  expect(calls).toBe(2);
 });
 it("rejects a PDF returned after token rotation",async()=>{
  const {client,persistence}=harness((async(input)=>{
   if(String(input).endsWith("/v1/me"))return jsonResponse(mePayload);
   await persistence.saveSession(newSession);
   return new Response("%PDF-synthetic",{headers:{"content-type":"application/pdf"}});
  }) as typeof fetch);
  await persistence.saveSession(oldSession);
  const session=await client.openCommercialEmailSession("user-1",mePayload.memberships[0]!.businessId,"branch","document");
  await expect(session.preview("delivery")).rejects.toBeInstanceOf(SessionExpiredError);
 });
});

describe("Native business briefing account scope",()=>{
 it("reads only the pinned account and never replays under a different session",async()=>{
  const seen:string[]=[];const {client,persistence}=harness((async(input,init)=>{
   seen.push(String(input));expect(new Headers(init?.headers).get("authorization")).toBe("Bearer access-old");
   if(String(input).endsWith("/v1/me"))return jsonResponse(mePayload);
   return jsonResponse({businessId:"business",branchId:"branch",range:"today"});
  }) as typeof fetch);
  await persistence.saveSession(oldSession);
  await expect(client.getBusinessBriefing("user-1","business","branch","today")).resolves.toMatchObject({range:"today"});
  await expect(client.getBusinessBriefing("other","business","branch","today")).rejects.toBeInstanceOf(SessionExpiredError);
  expect(seen.filter(x=>x.includes("/intelligence/briefing"))).toHaveLength(1);
 });
});

describe("Native internal task actions",()=>{
 it("pins account, sends reviewed revision, and does not retry stale actions",async()=>{
  const seen:string[]=[];const {client,persistence}=harness((async(input,init)=>{
   const path=String(input);seen.push(path);expect(new Headers(init?.headers).get("authorization")).toBe("Bearer access-old");
   if(path.endsWith("/v1/me"))return jsonResponse(mePayload);
   expect(init?.method).toBe("PATCH");expect(JSON.parse(String(init?.body))).toEqual({state:"DONE",expectedState:"OPEN",expectedUpdatedAt:"2026-11-30T00:00:00Z"});return jsonResponse({error:"BUSINESS_ACTION_STALE"},409);
  }) as typeof fetch);
  await persistence.saveSession(oldSession);
  const task={id:"task",businessId:"business",branchId:"branch",state:"OPEN",updatedAt:"2026-11-30T00:00:00Z"} as import("@tradeos/contracts").BusinessActionItem;
  await expect(client.updateBusinessAction("user-1","business","branch",task,"DONE")).rejects.toBeDefined();
  expect(seen).toHaveLength(2);
  expect(()=>client.updateBusinessAction("user-1","other","branch",task,"DONE")).toThrow();
  expect(seen).toHaveLength(2);
 });
});

describe("Native owner automation review",()=>{
 it("sends versioned configuration and does not replay an uncertain decision",async()=>{
  const seen:string[]=[];const {client,persistence}=harness((async(input,init)=>{
   const path=String(input);seen.push(path);expect(new Headers(init?.headers).get("authorization")).toBe("Bearer access-old");
   if(path.endsWith("/v1/me"))return jsonResponse(mePayload);
   if(init?.method==="PUT"){expect(JSON.parse(String(init.body))).toEqual({enabled:true,minSeverity:"HIGH",expectedVersion:2});return jsonResponse({businessId:"b",branchId:"br"});}
   expect(JSON.parse(String(init?.body))).toEqual({decision:"APPROVE"});return jsonResponse({error:"SESSION_EXPIRED"},401);
  }) as typeof fetch);await persistence.saveSession(oldSession);
  await client.saveMerchantAutomation("user-1","b","br",{enabled:true,minSeverity:"HIGH",expectedVersion:2});
  await expect(client.decideMerchantAutomation("user-1","b","br","run","APPROVE")).rejects.toBeInstanceOf(SessionExpiredError);
  expect(seen).toHaveLength(4);
 });
});

describe("Native merchant billing account scope",()=>{
 it("pins the read to the verified account and does not replay under another user",async()=>{
  const seen:string[]=[];const {client,persistence}=harness((async(input,init)=>{
   const path=String(input);seen.push(path);expect(new Headers(init?.headers).get("authorization")).toBe("Bearer access-old");
   if(path.endsWith("/v1/me"))return jsonResponse(mePayload);
   expect(init?.method).toBe("GET");expect(init?.cache).toBe("no-store");expect(path).toContain("/v1/billing/overview?businessId=business");return jsonResponse({businessId:"business"});
  }) as typeof fetch);
  await persistence.saveSession(oldSession);
  await expect(client.getMerchantBillingOverview("user-1","business")).resolves.toMatchObject({businessId:"business"});
  await expect(client.getMerchantBillingOverview("other","business")).rejects.toBeInstanceOf(SessionExpiredError);
  expect(seen.filter(p=>p.includes("/v1/billing/overview"))).toHaveLength(1);
 });
});

describe("Verified mobile receipt and commercial PDF delivery",()=>{
 const business="11111111-1111-4111-8111-111111111111",branch="22222222-2222-4222-8222-222222222222",id="33333333-3333-4333-8333-333333333333";
 const pdf="%PDF-1.4\n"+"x".repeat(120);
 it("uses the authenticated scoped endpoint without redirects or automatic identity replay",async()=>{
  let calls=0;
  const {client,persistence}=harness((async(input,init)=>{
   calls++;const url=new URL(String(input));
   expect(url.pathname).toContain("/v1/sales/"+id+"/receipt.pdf");
   expect(url.searchParams.get("businessId")).toBe(business);expect(url.searchParams.get("branchId")).toBe(branch);
   expect(url.searchParams.get("paper")).toBe("58mm");expect(init?.redirect).toBe("error");expect(init?.cache).toBe("no-store");
   expect(new Headers(init?.headers).get("authorization")).toBe("Bearer access-old");
   return new Response(pdf,{headers:{"content-type":"application/pdf; charset=binary"}});
  }) as typeof fetch);
  await persistence.saveSession(oldSession);
  expect(new TextDecoder().decode(await client.downloadDocumentPdf("receipt",business,branch,id,"58mm"))).toBe(pdf);
  await expect(client.downloadDocumentPdf("receipt",business,"wrong",id,"A5")).rejects.toThrow(/invalid/i);
  expect(calls).toBe(1);
 });
 it("refuses a changed session, invalid MIME, length and unauthorized response",async()=>{
  for(const response of [()=>new Response(pdf,{headers:{"content-type":"application/pdf-html"}}),()=>new Response(pdf,{headers:{"content-type":"application/pdf","content-length":"6000001"}}),()=>new Response("%PDF-",{headers:{"content-type":"application/pdf"}}),()=>new Response("Unauthorized",{status:401})]){
   const {client,persistence}=harness((async()=>response()) as typeof fetch);
   await persistence.saveSession(oldSession);
   await expect(client.downloadDocumentPdf("document",business,branch,id,"A5")).rejects.toThrow();
  }
  const f=harness((async()=>{await f.persistence.saveSession(newSession);return new Response(pdf,{headers:{"content-type":"application/pdf"}});}) as typeof fetch);
  await f.persistence.saveSession(oldSession);
  await expect(f.client.downloadDocumentPdf("document",business,branch,id,"A5")).rejects.toBeInstanceOf(SessionExpiredError);
 });
});

it("never retries an old 401 with a replacement account or exposes its successful response",async()=>{
 for(const status of [200,401]){
  const seen:string[]=[];
  const {client,persistence}=harness(async(input,init)=>{
   seen.push(String(input));
   expect(new Headers(init?.headers).get("authorization")).toBe("Bearer access-old");
   await persistence.saveSession(newSession);
   return jsonResponse(status===200?mePayload:{error:"AUTH_REQUIRED"},status);
  });
  await persistence.saveSession(oldSession);
  await expect(client.getMe()).rejects.toBeInstanceOf(SessionExpiredError);
  expect(seen).toHaveLength(1);expect(await persistence.loadSession()).toEqual(newSession);
 }
});

describe("Mobile economic synchronization identity",()=>{
 const actor={userId:"user-1",businessId:"11111111-1111-4111-8111-111111111111",branchId:"22222222-2222-4222-8222-222222222222",role:"OWNER",staffId:"staff-1"};
 const request={mutations:[{clientId:"mobile-11111111-1111-4111-8111-111111111111",clientMutationId:"original",businessId:actor.businessId,branchId:actor.branchId,mutationType:"SALE_CREATE",occurredAt:"2026-12-01T00:00:00Z",payload:{}}]};
 it("retains the original ID and never replays an unauthorized write using refreshed tokens",async()=>{
  const seen:string[]=[];
  const {client,persistence}=harness(async(url)=>{
   const path=String(url);seen.push(path);
   if(path.endsWith("/v1/me"))return jsonResponse({...mePayload,client:{...mePayload.client,deviceKey:request.mutations[0]!.clientId}});
   if(path.endsWith("/v1/sync"))return jsonResponse({error:"AUTH_REQUIRED"},401);
   throw Error("Unexpected request");
  });
  await persistence.saveSession(oldSession);await persistence.getOrCreateDeviceKey();
  await expect(client.pushForWorkspace(actor,request)).rejects.toBeInstanceOf(SessionExpiredError);
  expect(seen).toHaveLength(2);expect(seen[1]).toContain("/v1/sync");
  expect(await persistence.loadSession()).toEqual(oldSession);
  await expect(client.pushForWorkspace(actor,{mutations:[{...request.mutations[0]!,branchId:"other"}]})).rejects.toThrow(/workspace/i);
  expect(seen).toHaveLength(2);
 });
 it("does not send a transaction when the authenticated device differs",async()=>{
  let calls=0;
  const {client,persistence}=harness(async()=>{calls++;return jsonResponse(mePayload);});
  await persistence.saveSession(oldSession);await persistence.getOrCreateDeviceKey();
  await expect(client.pushForWorkspace(actor,request)).rejects.toBeInstanceOf(SessionExpiredError);
  expect(calls).toBe(1);
 });
});
