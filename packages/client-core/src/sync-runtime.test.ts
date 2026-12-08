import { describe, expect, it } from "vitest";
import { isMutationServerReady } from "./sync-runtime.js";

const businessId = "11111111-1111-4111-8111-111111111111";
const branchId = "22222222-2222-4222-8222-222222222222";

describe("isMutationServerReady", () => {
  it("allows branch-optional master-data mutations without a branch", () => {
    expect(isMutationServerReady({ businessId, mutationType: "CATALOG_ITEM_CREATE" })).toBe(true);
  });

  it("requires a valid branch for economic mutations", () => {
    expect(isMutationServerReady({ businessId, mutationType: "SALE_CREATE" })).toBe(false);
    expect(isMutationServerReady({ businessId, branchId, mutationType: "SALE_CREATE" })).toBe(true);
  });

  it("rejects an invalid business id", () => {
    expect(isMutationServerReady({ businessId: "not-a-uuid", branchId, mutationType: "SALE_CREATE" })).toBe(false);
  });

  it("rejects an invalid branch id", () => {
    expect(isMutationServerReady({ businessId, branchId: "not-a-uuid", mutationType: "SALE_CREATE" })).toBe(false);
  });
});

import type { QueueSnapshot, QueueSnapshotStorage } from "./sync-runtime.js";
import { OfflineMutationQueue } from "./sync-runtime.js";

class TestSnapshotStorage implements QueueSnapshotStorage {
  saved: QueueSnapshot | null;

  constructor(initial: QueueSnapshot | null = null) {
    this.saved = initial;
  }

  async load(): Promise<QueueSnapshot | null> {
    return this.saved;
  }

  async save(snapshot: QueueSnapshot): Promise<void> {
    this.saved = snapshot;
  }
}

function mutation(overrides: Partial<import("./sync-runtime.js").QueuedMutation> = {}) {
  return {
    clientId: "client-1",
    clientMutationId: "mutation-1",
    businessId,
    branchId,
    mutationType: "SALE_CREATE",
    occurredAt: "2026-10-10T08:00:00.000Z",
    payload: { totalMinor: 1000 },
    ...overrides,
  };
}

describe("OfflineMutationQueue lifecycle", () => {
  it("deduplicates enqueue by clientMutationId", async () => {
    const storage = new TestSnapshotStorage();
    const queue = new OfflineMutationQueue(storage, {
      now: () => "2026-10-10T09:00:00.000Z",
      createMutationId: () => "replacement-1",
    });

    expect(await queue.enqueue(mutation())).toBe(true);
    expect(await queue.enqueue(mutation({ payload: { totalMinor: 2000 } }))).toBe(false);
    expect((await queue.getSnapshot()).pending).toHaveLength(1);
  });

  it("returns defensive snapshots so callers cannot mutate persisted queue state", async () => {
    const storage = new TestSnapshotStorage();
    const queue = new OfflineMutationQueue(storage, {
      now: () => "2026-10-10T09:00:00.000Z",
      createMutationId: () => "replacement-1",
    });
    await queue.enqueue(mutation());

    const first = await queue.getSnapshot();
    first.pending[0]!.mutationType = "MUTATED_BY_CALLER";
    (first.pending[0]!.payload as { totalMinor: number }).totalMinor = 9999;
    first.pending.push(mutation({ clientMutationId: "caller-added" }));

    const second = await queue.getSnapshot();
    expect(second.pending).toHaveLength(1);
    expect(second.pending[0]!.mutationType).toBe("SALE_CREATE");
    expect(second.pending[0]!.payload).toEqual({ totalMinor: 1000 });
  });

  it("counts pending, blocked and failed entries against the active business", async () => {
    const otherBusinessId = "33333333-3333-4333-8333-333333333333";
    const failedMutation = mutation({ clientMutationId: "failed-1" });
    const storage = new TestSnapshotStorage({
      pending: [
        mutation({ clientMutationId: "ready-1" }),
        mutation({ clientMutationId: "bad-branch", branchId: "invalid" }),
        mutation({ clientMutationId: "other-business", businessId: otherBusinessId }),
      ],
      failed: [{
        mutation: failedMutation,
        result: {
          clientMutationId: "failed-1",
          status: "REJECTED",
          serverReceivedAt: "2026-10-10T08:05:00.000Z",
          errorCode: "DENIED",
        },
        failedAt: "2026-10-10T08:06:00.000Z",
      }],
    });
    const queue = new OfflineMutationQueue(storage, {
      now: () => "2026-10-10T09:00:00.000Z",
      createMutationId: () => "replacement-1",
    });

    expect(await queue.getState(businessId)).toEqual({ pending: 3, blocked: 2, failed: 1 });
    expect(await queue.getState(null)).toEqual({ pending: 3, blocked: 3, failed: 1 });
  });

  it("retries a failed mutation with a new stable identity and timestamp", async () => {
    const failedMutation = mutation({ clientMutationId: "failed-1", payload: { totalMinor: 2500 } });
    const storage = new TestSnapshotStorage({
      pending: [],
      failed: [{
        mutation: failedMutation,
        result: {
          clientMutationId: "failed-1",
          status: "REJECTED",
          serverReceivedAt: "2026-10-10T08:05:00.000Z",
          errorCode: "VALIDATION",
        },
        failedAt: "2026-10-10T08:06:00.000Z",
      }],
    });
    const queue = new OfflineMutationQueue(storage, {
      now: () => "2026-10-10T09:00:00.000Z",
      createMutationId: () => "replacement-1",
    });

    expect(await queue.retryFailed("failed-1")).toBe(true);
    const snapshot = await queue.getSnapshot();
    expect(snapshot.failed).toEqual([]);
    expect(snapshot.pending).toEqual([{
      ...failedMutation,
      clientMutationId: "replacement-1",
      occurredAt: "2026-10-10T09:00:00.000Z",
    }]);
  });

  it("retains replay conflicts and ambiguous historical failures instead of generating a new economic ID",async()=>{
    for(const errorCode of ["FINANCIAL_REPLAY_CONFLICT","PURCHASE_REPLAY_CONFLICT","CREDIT_PURCHASE_REPLAY_CONFLICT","SALE_DEVICE_REPLAY_CONFLICT","SALE_REPLAY_INCOMPLETE","SYNC_INGEST_FAILED","MUTATION_APPLY_FAILED"]){
      const initial:QueueSnapshot={pending:[],failed:[{mutation:mutation(),result:{clientMutationId:"mutation-1",status:"REJECTED",serverReceivedAt:"2026-10-10T08:05:00.000Z",errorCode},failedAt:"2026-10-10T08:06:00.000Z"}]};
      let allocated=0;
      const queue=new OfflineMutationQueue(new TestSnapshotStorage(initial),{now:()=>"2026-10-10T09:00:00.000Z",createMutationId:()=>{allocated++;return "unsafe-new-id";}});
      expect(await queue.retryFailed("mutation-1")).toBe(false);
      expect(allocated).toBe(0);
      expect(await queue.getSnapshot()).toEqual(initial);
    }
  });

  it("dismisses only the requested failed mutation", async () => {
    const toFailed = (id: string) => ({
      mutation: mutation({ clientMutationId: id }),
      result: {
        clientMutationId: id,
        status: "REJECTED" as const,
        serverReceivedAt: "2026-10-10T08:05:00.000Z",
      },
      failedAt: "2026-10-10T08:06:00.000Z",
    });
    const storage = new TestSnapshotStorage({ pending: [], failed: [toFailed("failed-1"), toFailed("failed-2")] });
    const queue = new OfflineMutationQueue(storage, {
      now: () => "2026-10-10T09:00:00.000Z",
      createMutationId: () => "replacement-1",
    });

    expect(await queue.dismissFailed("failed-1")).toBe(true);
    expect((await queue.getSnapshot()).failed.map((entry) => entry.mutation.clientMutationId)).toEqual(["failed-2"]);
  });
});

import type { SyncTransport } from "./sync-runtime.js";

class RecordingTransport implements SyncTransport {
  readonly responseForTest: import("@tradeos/contracts").SyncResponse;
  calls: import("@tradeos/contracts").SyncPushRequest[] = [];
  constructor(private readonly response: import("@tradeos/contracts").SyncResponse) { this.responseForTest = response; }
  async push(request: import("@tradeos/contracts").SyncPushRequest) {
    this.calls.push(request);
    return this.response;
  }
}

describe("OfflineMutationQueue flush", () => {
  it("sends only ready mutations for the active business in source order and caps the batch at 100", async () => {
    const otherBusinessId = "33333333-3333-4333-8333-333333333333";
    const active = Array.from({ length: 101 }, (_, index) => mutation({ clientMutationId: `active-${index}` }));
    const storage = new TestSnapshotStorage({
      pending: [
        mutation({ clientMutationId: "other", businessId: otherBusinessId }),
        mutation({ clientMutationId: "blocked", branchId: "invalid" }),
        ...active,
      ],
      failed: [],
    });
    const transport = new RecordingTransport({ mutationResults: [], events: [] });
    const queue = new OfflineMutationQueue(storage, {
      now: () => "2026-10-10T09:00:00.000Z",
      createMutationId: () => "replacement-1",
    });

    const summary = await queue.flush({ activeBusinessId: businessId, online: true, transport });

    expect(transport.calls).toHaveLength(1);
    expect(transport.calls[0]!.mutations).toHaveLength(100);
    expect(transport.calls[0]!.mutations.map((item) => item.clientMutationId)).toEqual(active.slice(0, 100).map((item) => item.clientMutationId));
    expect(summary.attempted).toBe(100);
    const pendingIds = (await queue.getSnapshot()).pending.map((item) => item.clientMutationId);
    expect(pendingIds).toContain("other");
    expect(pendingIds).toContain("blocked");
    expect(pendingIds).toContain("active-100");
  });

  it("does not call transport while offline or without an active business", async () => {
    const storage = new TestSnapshotStorage({ pending: [mutation()], failed: [] });
    const transport = new RecordingTransport({ mutationResults: [], events: [] });
    const queue = new OfflineMutationQueue(storage, {
      now: () => "2026-10-10T09:00:00.000Z",
      createMutationId: () => "replacement-1",
    });

    expect((await queue.flush({ activeBusinessId: businessId, online: false, transport })).attempted).toBe(0);
    expect((await queue.flush({ activeBusinessId: null, online: true, transport })).attempted).toBe(0);
    expect(transport.calls).toHaveLength(0);
    expect((await queue.getSnapshot()).pending).toHaveLength(1);
  });

  it("removes applied, moves rejected to failed, and retains received or missing results", async () => {
    const entries = ["applied", "rejected", "received", "missing"].map((id) => mutation({ clientMutationId: id }));
    const storage = new TestSnapshotStorage({ pending: entries, failed: [] });
    const transport = new RecordingTransport({
      mutationResults: [
        { clientMutationId: "applied", status: "APPLIED", serverReceivedAt: "2026-10-10T08:10:00.000Z", result: { saleId: "sale-1" } },
        { clientMutationId: "rejected", status: "REJECTED", serverReceivedAt: "2026-10-10T08:10:01.000Z", errorCode: "VALIDATION", errorMessage: "Bad sale" },
        { clientMutationId: "received", status: "RECEIVED", serverReceivedAt: "2026-10-10T08:10:02.000Z" },
      ],
      events: [],
    });
    const queue = new OfflineMutationQueue(storage, {
      now: () => "2026-10-10T09:00:00.000Z",
      createMutationId: () => "replacement-1",
    });

    const summary = await queue.flush({ activeBusinessId: businessId, online: true, transport });
    expect(summary).toMatchObject({ applied: 1, rejected: 1, received: 2, attempted: 4, pending: 2, failed: 1 });

    const snapshot = await queue.getSnapshot();
    expect(snapshot.pending.map((item) => item.clientMutationId).sort()).toEqual(["missing", "received"]);
    expect(snapshot.failed).toHaveLength(1);
    expect(snapshot.failed[0]).toEqual({
      mutation: entries[1],
      result: transport.responseForTest?.mutationResults?.[1],
      failedAt: "2026-10-10T09:00:00.000Z",
    });
  });
});

class RejectingTransport implements SyncTransport {
  calls = 0;
  async push(): Promise<never> {
    this.calls += 1;
    throw new Error("network unavailable");
  }
}

class FailingSaveStorage extends TestSnapshotStorage {
  failSaves = false;
  override async save(snapshot: QueueSnapshot): Promise<void> {
    if (this.failSaves) throw new Error("durable storage unavailable");
    await super.save(snapshot);
  }
}

class DeferredTransport implements SyncTransport {
  calls = 0;
  private resolveResponse!: (response: import("@tradeos/contracts").SyncResponse) => void;
  readonly pending = new Promise<import("@tradeos/contracts").SyncResponse>((resolve) => {
    this.resolveResponse = resolve;
  });

  async push() {
    this.calls += 1;
    return this.pending;
  }

  resolve(response: import("@tradeos/contracts").SyncResponse) {
    this.resolveResponse(response);
  }
}

describe("OfflineMutationQueue flush failure safety", () => {
  it("leaves the durable snapshot unchanged when transport fails", async () => {
    const initial = { pending: [mutation()], failed: [] };
    const storage = new TestSnapshotStorage(initial);
    const transport = new RejectingTransport();
    const queue = new OfflineMutationQueue(storage, {
      now: () => "2026-10-10T09:00:00.000Z",
      createMutationId: () => "replacement-1",
    });

    await expect(queue.flush({ activeBusinessId: businessId, online: true, transport })).rejects.toThrow("network unavailable");
    expect(transport.calls).toBe(1);
    expect(await queue.getSnapshot()).toEqual(initial);
  });

  it("keeps the original mutation identity when local save fails after the server applies it", async () => {
    const initial = { pending: [mutation()], failed: [] };
    const storage = new FailingSaveStorage(initial);
    const transport = new RecordingTransport({
      mutationResults: [{
        clientMutationId: "mutation-1",
        status: "APPLIED",
        serverReceivedAt: "2026-10-10T08:10:00.000Z",
      }],
      events: [],
    });
    const queue = new OfflineMutationQueue(storage, {
      now: () => "2026-10-10T09:00:00.000Z",
      createMutationId: () => "replacement-1",
    });
    storage.failSaves = true;

    await expect(queue.flush({ activeBusinessId: businessId, online: true, transport })).rejects.toThrow("durable storage unavailable");
    storage.failSaves = false;
    expect((await queue.getSnapshot()).pending[0]).toMatchObject({
      clientId: "client-1",
      clientMutationId: "mutation-1",
      businessId,
    });
  });

  it("coalesces concurrent flush calls so one batch is transmitted once", async () => {
    const storage = new TestSnapshotStorage({ pending: [mutation()], failed: [] });
    const transport = new DeferredTransport();
    const queue = new OfflineMutationQueue(storage, {
      now: () => "2026-10-10T09:00:00.000Z",
      createMutationId: () => "replacement-1",
    });

    const first = queue.flush({ activeBusinessId: businessId, online: true, transport });
    const second = queue.flush({ activeBusinessId: businessId, online: true, transport });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(transport.calls).toBe(1);

    transport.resolve({
      mutationResults: [{
        clientMutationId: "mutation-1",
        status: "APPLIED",
        serverReceivedAt: "2026-10-10T08:10:00.000Z",
      }],
      events: [],
    });
    const [firstSummary, secondSummary] = await Promise.all([first, second]);
    expect(firstSummary).toEqual(secondSummary);
    expect(transport.calls).toBe(1);
  });
});

describe("OfflineMutationQueue concurrent local writes", () => {
  it("preserves a mutation enqueued while a flush is waiting on the network", async () => {
    const storage = new TestSnapshotStorage({ pending: [mutation()], failed: [] });
    const transport = new DeferredTransport();
    const queue = new OfflineMutationQueue(storage, {
      now: () => "2026-10-10T09:00:00.000Z",
      createMutationId: () => "replacement-1",
    });

    const flushing = queue.flush({ activeBusinessId: businessId, online: true, transport });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(transport.calls).toBe(1);

    await queue.enqueue(mutation({ clientMutationId: "queued-during-flush" }));
    transport.resolve({
      mutationResults: [{
        clientMutationId: "mutation-1",
        status: "APPLIED",
        serverReceivedAt: "2026-10-10T08:10:00.000Z",
      }],
      events: [],
    });
    await flushing;

    expect((await queue.getSnapshot()).pending.map((entry) => entry.clientMutationId)).toEqual(["queued-during-flush"]);
  });
});

describe("explicit transaction acknowledgement",()=>{
  const make=(storage:QueueSnapshotStorage)=>new OfflineMutationQueue(storage,{now:()=>"2026-11-25T00:00:00Z",createMutationId:()=>"replacement"});
  const applied={clientMutationId:"mutation-1",status:"APPLIED" as const,serverReceivedAt:"2026-11-25T00:00:00Z"};
  it("records scoped evidence only after durable APPLIED and rejects duplicate IDs",async()=>{
    const queue=make(new TestSnapshotStorage());
    await queue.enqueue(mutation());
    expect(queue.hasAppliedAcknowledgement("mutation-1",businessId,branchId)).toBe(false);
    await queue.flush({activeBusinessId:businessId,online:true,transport:new RecordingTransport({mutationResults:[applied],events:[]})});
    expect(queue.hasAppliedAcknowledgement("mutation-1",businessId,branchId)).toBe(true);
    expect(queue.hasAppliedAcknowledgement("mutation-1",businessId,"other")).toBe(false);
    expect(await queue.enqueue(mutation())).toBe(false);
  });
  it("exposes a completed receipt identity only for a scoped durable sale acknowledgement",async()=>{
    const id="12345678-1234-4123-8123-123456789012";
    for(const [type,status,expected] of [["SALE_CREATE","COMPLETED",id],["SALE_CREATE","AWAITING_PAYMENT",undefined],["EXPENSE_CREATE","COMPLETED",undefined]] as const){
      const queue=make(new TestSnapshotStorage());
      await queue.enqueue({...mutation(),mutationType:type});
      await queue.flush({activeBusinessId:businessId,online:true,transport:new RecordingTransport({mutationResults:[{...applied,result:{saleId:id,status}}],events:[]})});
      expect(queue.getCompletedSaleId("mutation-1",businessId,branchId)).toBe(expected);
      expect(queue.getCompletedSaleId("mutation-1",businessId,"wrong")).toBeUndefined();
    }
  });
  it("retains ambiguous duplicate acknowledgements for same-ID retry",async()=>{
    const queue=make(new TestSnapshotStorage());
    await queue.enqueue(mutation());
    await queue.flush({activeBusinessId:businessId,online:true,transport:new RecordingTransport({mutationResults:[applied,{...applied,status:"REJECTED"}],events:[]})});
    expect(queue.hasAppliedAcknowledgement("mutation-1",businessId,branchId)).toBe(false);
    expect((await queue.getSnapshot()).pending).toHaveLength(1);
  });
  it("does not infer success from a failed local persistence write",async()=>{
    const storage=new TestSnapshotStorage();const queue=make(storage);
    await queue.enqueue(mutation());
    storage.save=async()=>{throw new Error("storage unavailable");};
    await expect(queue.flush({activeBusinessId:businessId,online:true,transport:new RecordingTransport({mutationResults:[applied],events:[]})})).rejects.toThrow();
    expect(queue.hasAppliedAcknowledgement("mutation-1",businessId,branchId)).toBe(false);
  });
});

it("keeps another branch's original mutation pending when explicitly scoped",async()=>{
 const otherBranch="33333333-3333-4333-8333-333333333333";
 const queue=new OfflineMutationQueue(new TestSnapshotStorage(),{now:()=>"2026-12-01T00:00:00Z",createMutationId:()=>"replacement"});
 await queue.enqueue(mutation({clientMutationId:"current"}));await queue.enqueue(mutation({clientMutationId:"other",branchId:otherBranch}));
 expect(await queue.getState(businessId,branchId)).toMatchObject({pending:2,blocked:1});
 const result=await queue.flush({activeBusinessId:businessId,activeBranchId:branchId,online:true,transport:{async push(request){
  expect(request.mutations.map(m=>m.clientMutationId)).toEqual(["current"]);
  return {events:[],mutationResults:[{clientMutationId:"current",status:"APPLIED",serverReceivedAt:"2026-12-01T00:00:00Z"}]};
 }}});
 expect(result).toMatchObject({applied:1,pending:1,blocked:1});
 expect((await queue.getSnapshot()).pending.map(m=>m.clientMutationId)).toEqual(["other"]);
});

it("requires exact scoped customer payment identity, amount and balance evidence",async()=>{
 const customerId="11111111-1111-4111-8111-111111111111",paymentId="22222222-2222-4222-8222-222222222222";
 const result={paymentId,customerId,amountMinor:500,balanceMinor:-100,status:"SUCCEEDED"};
 for(const [evidence,valid] of [[result,true],[{...result,amountMinor:501},false],[{...result,customerId:paymentId},false],[{...result,balanceMinor:1.5},false],[{...result,status:"PENDING"},false]] as const){
  const queue=new OfflineMutationQueue(new TestSnapshotStorage(),{now:()=>"2026-12-01T00:00:00Z",createMutationId:()=>"replacement"});
  await queue.enqueue({...mutation(),mutationType:"CUSTOMER_PAYMENT_CREATE",payload:{customerId,amountMinor:500}});
  await queue.flush({activeBusinessId:businessId,activeBranchId:branchId,online:true,transport:new RecordingTransport({events:[],mutationResults:[{clientMutationId:"mutation-1",status:"APPLIED",serverReceivedAt:"2026-12-01T00:00:00Z",result:evidence}]})});
  expect(queue.getCompletedCustomerPayment("mutation-1",businessId,branchId)).toEqual(valid?{paymentId,customerId,amountMinor:500,balanceMinor:-100}:undefined);
  expect(queue.getCompletedCustomerPayment("mutation-1",businessId,"wrong")).toBeUndefined();
  expect(queue.hasAppliedAcknowledgement("mutation-1",businessId,branchId)).toBe(valid);
  expect((await queue.getSnapshot()).pending.map(m=>m.clientMutationId)).toEqual(valid?[]:["mutation-1"]);
  if(!valid){
   await queue.flush({activeBusinessId:businessId,activeBranchId:branchId,online:true,transport:new RecordingTransport({events:[],mutationResults:[{clientMutationId:"mutation-1",status:"APPLIED",serverReceivedAt:"2026-12-01T00:01:00Z",result}]})});
   expect((await queue.getSnapshot()).pending).toHaveLength(0);
   expect(queue.getCompletedCustomerPayment("mutation-1",businessId,branchId)?.paymentId).toBe(paymentId);
  }
 }
});


describe("offline acknowledgement and retry identity integrity",()=>{
 const failed=(id:string)=>({mutation:mutation({clientMutationId:id}),result:{clientMutationId:id,status:"REJECTED" as const,serverReceivedAt:"2026-12-01T00:00:00Z",errorCode:"VALIDATION"},failedAt:"2026-12-01T00:00:00Z"});
 it("does not replace a failed mutation with an existing or blank ID",async()=>{
  for(const id of ["pending","failed","other-failed",""]){
   const initial={pending:[mutation({clientMutationId:"pending"})],failed:[failed("failed"),failed("other-failed")]};
   const queue=new OfflineMutationQueue(new TestSnapshotStorage(initial),{now:()=>"2026-12-01T00:00:00Z",createMutationId:()=>id});
   expect(await queue.retryFailed("failed")).toBe(false);expect(await queue.getSnapshot()).toEqual(initial);
  }
 });
 it("does not reuse an already acknowledged ID or persist an invalid timestamp",async()=>{
  const initial={pending:[mutation()],failed:[failed("failed")]};
  let id="mutation-1",time="2026-12-01T00:00:00Z";
  const queue=new OfflineMutationQueue(new TestSnapshotStorage(initial),{now:()=>time,createMutationId:()=>id});
  await queue.flush({activeBusinessId:businessId,online:true,transport:new RecordingTransport({events:[],mutationResults:[{clientMutationId:id,status:"APPLIED",serverReceivedAt:time}]})});
  expect(await queue.retryFailed("failed")).toBe(false);
  id="new";time="invalid";expect(await queue.retryFailed("failed")).toBe(false);
  expect((await queue.getSnapshot()).failed).toEqual(initial.failed);
 });
 it("keeps original pending identities for invalid or ambiguous acknowledgements",async()=>{
  const good={clientMutationId:"mutation-1",status:"APPLIED" as const,serverReceivedAt:"2026-12-01T00:00:00Z"};
  for(const results of [[{...good,serverReceivedAt:"invalid"}],[good,{...good,serverReceivedAt:"invalid"}],[{...good,status:"REJECTED",serverReceivedAt:null}],[null]]){
   const queue=new OfflineMutationQueue(new TestSnapshotStorage({pending:[mutation()],failed:[]}),{now:()=>good.serverReceivedAt,createMutationId:()=>"new"});
   const response={events:[],mutationResults:results} as unknown as import("@tradeos/contracts").SyncResponse;
   expect(await queue.flush({activeBusinessId:businessId,online:true,transport:new RecordingTransport(response)})).toMatchObject({pending:1,applied:0,rejected:0});
   expect((await queue.getSnapshot()).pending).toEqual([mutation()]);
   expect(queue.hasAppliedAcknowledgement("mutation-1",businessId,branchId)).toBe(false);
  }
 });
 it("rejects malformed explicit branch even on branch-optional master data",()=>{
  expect(isMutationServerReady({businessId,branchId:"invalid",mutationType:"CUSTOMER_CREATE"})).toBe(false);
  expect(isMutationServerReady({businessId,mutationType:"CUSTOMER_CREATE"})).toBe(true);
 });
});

it("keeps exact original tab sale pending until matching linked sale acknowledgement",async()=>{
 const tabId="11111111-1111-4111-8111-111111111111",customerId="22222222-2222-4222-8222-222222222222",saleId="33333333-3333-4333-8333-333333333333";
 const m=mutation({mutationType:"SALE_CREATE",payload:{barTabId:tabId,customerId,paymentMethod:"CUSTOMER_CREDIT",lines:[{itemId:"item",saleUnitCode:"bottle",quantity:2,expectedUnitPriceMinor:500}]}});
 const storage=new TestSnapshotStorage(),q=new OfflineMutationQueue(storage,{now:()=>"2026-12-08T00:00:00Z",createMutationId:()=>"replacement"});
 await q.enqueue(m);
 const base={clientMutationId:m.clientMutationId,status:"APPLIED" as const,serverReceivedAt:"2026-12-08T00:00:00Z"};
 for(const evidence of [{saleId,status:"COMPLETED",totalMinor:1000},{saleId,barTabId:customerId,status:"COMPLETED",totalMinor:1000},{saleId,barTabId:tabId,status:"AWAITING_PAYMENT",totalMinor:1000},{saleId,barTabId:tabId,status:"COMPLETED",totalMinor:0},{saleId,barTabId:tabId,status:"COMPLETED",totalMinor:999}]){
  await q.flush({activeBusinessId:businessId,activeBranchId:branchId,online:true,transport:new RecordingTransport({events:[],mutationResults:[{...base,result:evidence}]})});
  expect((await q.getSnapshot()).pending).toEqual([m]);expect(q.hasAppliedAcknowledgement(m.clientMutationId,businessId,branchId)).toBe(false);
 }
 const resumed=new OfflineMutationQueue(storage,{now:()=>"2026-12-08T00:00:00Z",createMutationId:()=>"replacement"});
 await resumed.flush({activeBusinessId:businessId,activeBranchId:branchId,online:true,transport:{async push(request){expect(request.mutations).toEqual([m]);return {events:[],mutationResults:[{...base,result:{saleId,barTabId:tabId,status:"COMPLETED",totalMinor:1000}}]};}}});
 expect((await resumed.getSnapshot()).pending).toHaveLength(0);expect(resumed.getCompletedSale(m.clientMutationId,businessId,branchId)).toEqual({saleId,totalMinor:1000});
});

it("never regenerates an ID for a rejected tab sale with stale customer or price review",async()=>{
 const m=mutation({payload:{barTabId:"11111111-1111-4111-8111-111111111111",customerId:"22222222-2222-4222-8222-222222222222",paymentMethod:"CUSTOMER_CREDIT"}});
 const initial={pending:[],failed:[{mutation:m,result:{clientMutationId:m.clientMutationId,status:"REJECTED" as const,serverReceivedAt:"2026-12-08T00:00:00Z",errorCode:"SALE_PRICE_CHANGED_REVIEW_REQUIRED"},failedAt:"2026-12-08T00:00:00Z"}]};
 const q=new OfflineMutationQueue(new TestSnapshotStorage(initial),{now:()=>"2026-12-08T00:01:00Z",createMutationId:()=>"replacement"});
 expect(await q.retryFailed(m.clientMutationId)).toBe(false);
 expect(await q.getSnapshot()).toEqual(initial);
});
