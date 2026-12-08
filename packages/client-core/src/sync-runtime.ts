import type {
  ClientMutation,
  MutationResult,
  SyncPushRequest,
  SyncResponse,
} from "@tradeos/contracts";

export type CompletedCustomerPayment={paymentId:string;customerId:string;amountMinor:number;balanceMinor:number};

export type NativeCaptureActor={userId:string;staffId:string|null;role:string};
/** Local attribution only, never an authorization assertion sent to the server. */
export type QueuedMutation<TPayload = unknown> = ClientMutation<TPayload>&{capturedBy?:NativeCaptureActor};
function validCaptureActor(v:unknown):v is NativeCaptureActor{
 if(!v||typeof v!=="object"||Array.isArray(v))return false;
 const a=v as Partial<NativeCaptureActor>;
 return typeof a.userId==="string"&&!!a.userId.trim()&&typeof a.staffId==="string"&&!!a.staffId.trim()&&typeof a.role==="string"&&!!a.role.trim();
}
export function matchesNativeCaptureActor(m:QueuedMutation,actor:NativeCaptureActor):boolean{
 return validCaptureActor(m.capturedBy)&&validCaptureActor(actor)&&m.capturedBy.userId===actor.userId&&m.capturedBy.staffId===actor.staffId&&m.capturedBy.role===actor.role;
}
export function stampNativeMutation<T>(m:QueuedMutation<T>,actor:NativeCaptureActor):QueuedMutation<T>{
 if(!validCaptureActor(actor))throw Error("An authorized staff identity is required to capture this transaction.");
 if(m.capturedBy&&!matchesNativeCaptureActor(m,actor))throw Error("Original operator attribution cannot be replaced.");
 return {...m,capturedBy:{...actor}};
}

export type FailedMutation<TPayload = unknown, TResult = unknown> = {
  mutation: QueuedMutation<TPayload>;
  result: MutationResult<TResult>;
  failedAt: string;
};

export type { MutationResult, SyncPushRequest, SyncResponse };

export const MAX_SYNC_BATCH_SIZE = 100;

// A conflict can describe an operation already posted under its old ID.
// Reissuing it with a fresh ID would bypass the server replay protection.
const reconciliationRequiredCodes=new Set(["FINANCIAL_REPLAY_CONFLICT","PURCHASE_REPLAY_CONFLICT","CREDIT_PURCHASE_REPLAY_CONFLICT","SALE_DEVICE_REPLAY_CONFLICT","SALE_REPLAY_INCOMPLETE","SYNC_INGEST_FAILED","MUTATION_APPLY_FAILED"]);
export function requiresReconciliationBeforeRetry(result:Pick<MutationResult,"errorCode">):boolean{
  return typeof result.errorCode==="string"&&reconciliationRequiredCodes.has(result.errorCode);
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const branchOptionalMutationTypes = new Set([
  "CATALOG_ITEM_CREATE",
  "CATALOG_ITEM_UPDATE",
  "CATALOG_ITEM_ARCHIVE",
  "CATALOG_ITEM_REACTIVATE",
  "CUSTOMER_CREATE",
  "CUSTOMER_UPDATE",
  "SUPPLIER_CREATE",
  "SUPPLIER_UPDATE",
]);

export function isMutationServerReady(
  mutation: Pick<QueuedMutation, "businessId" | "branchId" | "mutationType">,
): boolean {
  if (typeof mutation.businessId!=="string"||!uuidPattern.test(mutation.businessId)) return false;
  if (mutation.branchId!==undefined&&(typeof mutation.branchId!=="string"||!uuidPattern.test(mutation.branchId)))return false;
  if (branchOptionalMutationTypes.has(mutation.mutationType)) return true;
  return typeof mutation.branchId==="string"&&uuidPattern.test(mutation.branchId);
}

export type QueueSnapshot = {
  pending: QueuedMutation[];
  failed: FailedMutation[];
};

/** Structural integrity for persisted native queues. Do not discard legacy
 * out-of-scope UUIDs or unknown mutation types: preserve them for review.
 * A duplicate economic ID or mismatched rejection cannot be replayed safely. */
export function isPersistedQueueSnapshot(value:unknown):value is QueueSnapshot{
 const record=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==="object"&&!Array.isArray(v);
 const nonblank=(v:unknown):v is string=>typeof v==="string"&&v.trim().length>0;
 const date=(v:unknown)=>typeof v==="string"&&Number.isFinite(Date.parse(v));
 if(!record(value)||!Array.isArray(value.pending)||!Array.isArray(value.failed))return false;
 const seen=new Set<string>();
 const mutation=(v:unknown):v is QueuedMutation=>{
  if(!record(v)||!nonblank(v.clientId)||!nonblank(v.clientMutationId)||!nonblank(v.businessId)||!(v.branchId===undefined||typeof v.branchId==="string")||!nonblank(v.mutationType)||!date(v.occurredAt)||!Object.prototype.hasOwnProperty.call(v,"payload")||v.payload===undefined||seen.has(v.clientMutationId))return false;
  if(v.capturedBy!==undefined&&!validCaptureActor(v.capturedBy))return false;
  seen.add(v.clientMutationId);return true;
 };
 if(!value.pending.every(mutation))return false;
 return value.failed.every(f=>record(f)&&mutation(f.mutation)&&date(f.failedAt)&&record(f.result)&&f.result.status==="REJECTED"&&f.result.clientMutationId===f.mutation.clientMutationId&&date(f.result.serverReceivedAt));
}

export function selectHeldDeviceReceiptIds(snapshot:QueueSnapshot,scope:{businessId:string;branchId:string;deviceKey:string;actor:NativeCaptureActor}){
 const same=(m:QueuedMutation)=>m.businessId===scope.businessId&&m.branchId===scope.branchId&&m.clientId===scope.deviceKey;
 const candidates=[...snapshot.pending.filter(m=>same(m)&&!matchesNativeCaptureActor(m,scope.actor)),...snapshot.failed.map(f=>f.mutation).filter(same)];
 const ids=[...new Set(candidates.map(m=>m.clientMutationId).filter(id=>/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(id)))].sort();
 return {ids:ids.slice(0,20),total:candidates.length,unqueryable:candidates.length-ids.length};
}
export interface QueueSnapshotStorage {
  load(): Promise<QueueSnapshot | null>;
  save(snapshot: QueueSnapshot): Promise<void>;
}

export interface QueueRuntimeOptions {
  now(): string;
  createMutationId(): string;
}

export type QueueState = {
  pending: number;
  blocked: number;
  failed: number;
};

export type FlushSummary = QueueState & {
  applied: number;
  received: number;
  rejected: number;
  attempted: number;
};

export interface SyncTransport {
  push(request: SyncPushRequest): Promise<SyncResponse>;
}

export type FlushOptions = {
  activeBusinessId: string | null;
  /** Optional current-branch restriction. Omit for existing business-wide clients. */
  activeBranchId?:string;
  /** Native clients opt into original operator checks. Legacy records are held. */
  activeActor?:NativeCaptureActor;
  online: boolean;
  transport: SyncTransport;
};

/** A customer receipt is not conclusively acknowledged by a status alone.
 * Match the server's immutable economic result to the original payload. */
function verifiedCustomerPayment(m:QueuedMutation,result:unknown):CompletedCustomerPayment|undefined{
 if(m.mutationType!=="CUSTOMER_PAYMENT_CREATE"||!result||typeof result!=="object"||Array.isArray(result)||!m.payload||typeof m.payload!=="object")return undefined;
 const payment=result as Record<string,unknown>,payload=m.payload as Record<string,unknown>;
 const uuid=(value:unknown):value is string=>typeof value==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
 if(payment.status!=="SUCCEEDED"||!uuid(payment.paymentId)||!uuid(payment.customerId)||payment.customerId!==payload.customerId||typeof payment.amountMinor!=="number"||!Number.isSafeInteger(payment.amountMinor)||payment.amountMinor<=0||payment.amountMinor!==payload.amountMinor||typeof payment.balanceMinor!=="number"||!Number.isSafeInteger(payment.balanceMinor))return undefined;
 return {paymentId:payment.paymentId,customerId:payment.customerId,amountMinor:payment.amountMinor,balanceMinor:payment.balanceMinor};
}

function electronicSale(m:QueuedMutation){return m.mutationType==="SALE_CREATE"&&!!m.payload&&typeof m.payload==="object"&&(m.payload as Record<string,unknown>).paymentProvider==="HUBTEL";}
function verifiedElectronicSale(m:QueuedMutation,result:unknown):{saleId:string;totalMinor:number;status:"AWAITING_PAYMENT"|"COMPLETED"}|undefined{
 if(!electronicSale(m)||!result||typeof result!=="object")return undefined;
 const r=result as Record<string,unknown>;
 if(typeof r.saleId!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(r.saleId)||typeof r.totalMinor!=="number"||!Number.isSafeInteger(r.totalMinor)||r.totalMinor<=0||(r.status!=="AWAITING_PAYMENT"&&r.status!=="COMPLETED"))return undefined;
 const payload=m.payload as {lines?:Array<{quantity?:unknown;expectedUnitPriceMinor?:unknown}>};
 // This enhanced native channel always supplies a reviewed price expectation.
 if(!Array.isArray(payload.lines)||!payload.lines.length)return undefined;
 let total=0;
 for(const l of payload.lines){
  if(typeof l.quantity!=="number"||!Number.isFinite(l.quantity)||l.quantity<=0||typeof l.expectedUnitPriceMinor!=="number"||!Number.isSafeInteger(l.expectedUnitPriceMinor)||l.expectedUnitPriceMinor<0)return undefined;
  const line=Math.round(l.quantity*l.expectedUnitPriceMinor);
  if(!Number.isSafeInteger(line)||!Number.isSafeInteger(total+line))return undefined;
  total+=line;
 }
 if(total!==r.totalMinor)return undefined;
 return {saleId:r.saleId,totalMinor:r.totalMinor,status:r.status};
}
function tabSale(m:QueuedMutation){return m.mutationType==="SALE_CREATE"&&!!m.payload&&typeof m.payload==="object"&&Object.hasOwn(m.payload,"barTabId");}
function verifiedTabSale(m:QueuedMutation,result:unknown):boolean{
 if(!tabSale(m)||!result||typeof result!=="object"||Array.isArray(result))return false;
 const r=result as Record<string,unknown>,p=m.payload as Record<string,unknown>;
 if(p.paymentMethod!=="CUSTOMER_CREDIT"||typeof p.barTabId!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(p.barTabId)||r.barTabId!==p.barTabId||r.status!=="COMPLETED"||typeof r.saleId!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(r.saleId)||typeof r.totalMinor!=="number"||!Number.isSafeInteger(r.totalMinor)||r.totalMinor<=0||!Array.isArray(p.lines)||!p.lines.length)return false;
 // Native tab checkout always supplies the reviewed customer price on each
 // line. This matches the current zero-tax canonical sale/quote calculation.
 let expected=0;
 for(const line of p.lines){
  if(!line||typeof line!=="object"||typeof line.quantity!=="number"||!Number.isFinite(line.quantity)||line.quantity<=0||typeof line.expectedUnitPriceMinor!=="number"||!Number.isSafeInteger(line.expectedUnitPriceMinor)||line.expectedUnitPriceMinor<0)return false;
  const amount=Math.round(line.quantity*line.expectedUnitPriceMinor);
  if(!Number.isSafeInteger(amount)||!Number.isSafeInteger(expected+amount))return false;
  expected+=amount;
 }
 return expected===r.totalMinor;
}
export class OfflineMutationQueue {
  // Bounded process-local evidence, recorded only after the APPLIED result
  // and durable queue write. Absence from pending is not proof of posting.
  private readonly acknowledged=new Map<string,{businessId:string;branchId:string|undefined;completedSaleId?:string;completedSaleTotalMinor?:number;customerPayment?:CompletedCustomerPayment;electronic?:{saleId:string;totalMinor:number;status:"AWAITING_PAYMENT"|"COMPLETED"}}>();
  getElectronicSale(id:string,businessId:string,branchId:string|undefined){
    const e=this.acknowledged.get(id);return e?.businessId===businessId&&e.branchId===branchId&&e.electronic?{...e.electronic}:undefined;
  }
  getCompletedCustomerPayment(id:string,businessId:string,branchId:string|undefined):CompletedCustomerPayment|undefined{
    const evidence=this.acknowledged.get(id);
    return evidence?.businessId===businessId&&evidence.branchId===branchId&&evidence.customerPayment?{...evidence.customerPayment}:undefined;
  }
  getCompletedSale(id:string,businessId:string,branchId:string|undefined):{saleId:string;totalMinor:number}|undefined{
    const evidence=this.acknowledged.get(id);
    if(evidence?.businessId!==businessId||evidence.branchId!==branchId||
      !evidence.completedSaleId||evidence.completedSaleTotalMinor===undefined)return undefined;
    return {saleId:evidence.completedSaleId,totalMinor:evidence.completedSaleTotalMinor};
  }
  getCompletedSaleId(id:string,businessId:string,branchId:string|undefined):string|undefined{
    const evidence=this.acknowledged.get(id);
    return evidence?.businessId===businessId&&evidence.branchId===branchId?evidence.completedSaleId:undefined;
  }
  hasAppliedAcknowledgement(id:string,businessId:string,branchId:string|undefined):boolean{
    const evidence=this.acknowledged.get(id);
    return !!evidence&&evidence.businessId===businessId&&evidence.branchId===branchId;
  }
  private inFlight: Promise<FlushSummary> | null = null;
  private storageMutationChain: Promise<void> = Promise.resolve();

  constructor(
    private readonly storage: QueueSnapshotStorage,
    private readonly runtime: QueueRuntimeOptions,
  ) {}

  enqueue(mutation: QueuedMutation): Promise<boolean> {
    return this.withStorageMutation(async () => {
      const snapshot = await this.readSnapshot();
      if (this.acknowledged.has(mutation.clientMutationId)||snapshot.pending.some((entry) => entry.clientMutationId === mutation.clientMutationId)||snapshot.failed.some(entry=>entry.mutation.clientMutationId===mutation.clientMutationId)) return false;
      snapshot.pending.push(cloneJson(mutation));
      await this.writeSnapshot(snapshot);
      return true;
    });
  }

  async getSnapshot(): Promise<QueueSnapshot> {
    return this.readSnapshot();
  }

  async getState(activeBusinessId: string | null,activeBranchId?:string,activeActor?:NativeCaptureActor): Promise<QueueState> {
    return queueStateFromSnapshot(await this.readSnapshot(), activeBusinessId,activeBranchId,activeActor);
  }

  retryFailed(clientMutationId: string): Promise<boolean> {
    return this.withStorageMutation(async () => {
      const snapshot = await this.readSnapshot();
      const index = snapshot.failed.findIndex((entry) => entry.mutation.clientMutationId === clientMutationId);
      if (index < 0) return false;

      if(requiresReconciliationBeforeRetry(snapshot.failed[index]!.result)||tabSale(snapshot.failed[index]!.mutation))return false;
      // A faulty ID generator must not replace a rejected economic record
      // with an identity already owned by another queued or applied mutation.
      const id=this.runtime.createMutationId();
      const occurredAt=this.runtime.now();
      if(typeof id!=="string"||!id.trim()||this.acknowledged.has(id)||snapshot.pending.some(m=>m.clientMutationId===id)||snapshot.failed.some(f=>f.mutation.clientMutationId===id)||typeof occurredAt!=="string"||!Number.isFinite(Date.parse(occurredAt)))return false;
      const [failed] = snapshot.failed.splice(index, 1);
      const replacement: QueuedMutation = {
        ...failed!.mutation,
        clientMutationId: id,
        occurredAt,
      };
      snapshot.pending.push(replacement);
      await this.writeSnapshot(snapshot);
      return true;
    });
  }

  dismissFailed(clientMutationId: string): Promise<boolean> {
    return this.withStorageMutation(async () => {
      const snapshot = await this.readSnapshot();
      const nextFailed = snapshot.failed.filter((entry) => entry.mutation.clientMutationId !== clientMutationId);
      if (nextFailed.length === snapshot.failed.length) return false;
      snapshot.failed = nextFailed;
      await this.writeSnapshot(snapshot);
      return true;
    });
  }

  flush(options: FlushOptions): Promise<FlushSummary> {
    if (this.inFlight) return this.inFlight;
    const inFlight = this.performFlush(options).finally(() => {
      if (this.inFlight === inFlight) this.inFlight = null;
    });
    this.inFlight = inFlight;
    return inFlight;
  }

  private async performFlush({ activeBusinessId, activeBranchId,activeActor,online, transport }: FlushOptions): Promise<FlushSummary> {
    const snapshot = await this.readSnapshot();
    if (!online || !activeBusinessId) return emptyFlushSummary(snapshot, activeBusinessId,activeBranchId,activeActor);

    const batch = snapshot.pending
      .filter((mutation) => mutation.businessId === activeBusinessId && (activeBranchId===undefined||mutation.branchId===activeBranchId) && (!activeActor||matchesNativeCaptureActor(mutation,activeActor)) && isMutationServerReady(mutation))
      .slice(0, MAX_SYNC_BATCH_SIZE);
    if (batch.length === 0) return emptyFlushSummary(snapshot, activeBusinessId,activeBranchId,activeActor);

    const response = await transport.push({ mutations: batch.map(({capturedBy:localActor,...wire})=>wire) });
    return this.withStorageMutation(async () => {
      const latestSnapshot = await this.readSnapshot();
      const resultsById=new Map<string,MutationResult>();
      const ambiguous=new Set<string>();
      if(!response||!Array.isArray(response.mutationResults))throw new Error("Invalid synchronization response; original records retained.");
      for(const result of response.mutationResults){
        if(!result||typeof result!=="object"||typeof result.clientMutationId!=="string")continue;
        const id=result.clientMutationId;
        if(resultsById.has(id)||ambiguous.has(id)||typeof result.serverReceivedAt!=="string"||!Number.isFinite(Date.parse(result.serverReceivedAt))||!["RECEIVED","APPLIED","REJECTED"].includes(result.status))ambiguous.add(id);
        else resultsById.set(id,result);
      }
      const appliedEvidence:QueuedMutation[]=[];
      const batchIds = new Set(batch.map((mutation) => mutation.clientMutationId));
      let applied = 0;
      let received = 0;
      let rejected = 0;

      const nextPending: QueuedMutation[] = [];
      const nextFailed = [...latestSnapshot.failed];

      for (const mutation of latestSnapshot.pending) {
        if (!batchIds.has(mutation.clientMutationId)) {
          nextPending.push(mutation);
          continue;
        }

        const result = resultsById.get(mutation.clientMutationId);
        if (!result || ambiguous.has(mutation.clientMutationId)||!["RECEIVED","APPLIED","REJECTED"].includes(result.status)||result.status === "RECEIVED") {
          nextPending.push(mutation);
          received += 1;
        } else if (result.status === "APPLIED") {
          if((mutation.mutationType==="CUSTOMER_PAYMENT_CREATE"&&!verifiedCustomerPayment(mutation,result.result))||(electronicSale(mutation)&&!verifiedElectronicSale(mutation,result.result))||(tabSale(mutation)&&!verifiedTabSale(mutation,result.result))){
            // The original ID must survive missing or inconsistent evidence.
            // Retrying this same ID is safe; issuing a replacement is not.
            nextPending.push(mutation);received+=1;continue;
          }
          applied += 1;appliedEvidence.push(mutation);
        } else {
          rejected += 1;
          if (!nextFailed.some((entry) => entry.mutation.clientMutationId === mutation.clientMutationId)) {
            nextFailed.push({ mutation, result, failedAt: this.runtime.now() });
          }
        }
      }

      const nextSnapshot = { pending: nextPending, failed: nextFailed };
      await this.writeSnapshot(nextSnapshot);
      for(const m of appliedEvidence){
        const result=resultsById.get(m.clientMutationId)?.result;
        const sale=result&&typeof result==="object"&&!Array.isArray(result)?result as Record<string,unknown>:null;
        const completedSaleId=m.mutationType==="SALE_CREATE"&&sale?.status==="COMPLETED"&&typeof sale.saleId==="string"&&
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sale.saleId)?sale.saleId:undefined;
        const completedSaleTotalMinor=completedSaleId&&typeof sale?.totalMinor==="number"&&
          Number.isSafeInteger(sale.totalMinor)&&sale.totalMinor>=0?sale.totalMinor:undefined;
        const customerPayment=verifiedCustomerPayment(m,result);
        const electronic=verifiedElectronicSale(m,result);
        this.acknowledged.set(m.clientMutationId,{businessId:m.businessId,branchId:m.branchId,
          ...(customerPayment?{customerPayment}:{}),
          ...(electronic?{electronic}:{}),
          ...(completedSaleId?{completedSaleId}:{}),
          ...(completedSaleTotalMinor!==undefined?{completedSaleTotalMinor}:{})});
      }
      while(this.acknowledged.size>1000){const oldest=this.acknowledged.keys().next().value;if(oldest===undefined)break;this.acknowledged.delete(oldest);}
      return {
        ...queueStateFromSnapshot(nextSnapshot, activeBusinessId,activeBranchId,activeActor),
        applied,
        received,
        rejected,
        attempted: batch.length,
      };
    });
  }

  private withStorageMutation<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.storageMutationChain.then(operation, operation);
    this.storageMutationChain = run.then(() => undefined, () => undefined);
    return run;
  }

  private async readSnapshot(): Promise<QueueSnapshot> {
    const snapshot = await this.storage.load();
    return cloneJson(snapshot ?? { pending: [], failed: [] });
  }

  private async writeSnapshot(snapshot: QueueSnapshot): Promise<void> {
    await this.storage.save(cloneJson(snapshot));
  }
}

function queueStateFromSnapshot(snapshot: QueueSnapshot, activeBusinessId: string | null,activeBranchId?:string,activeActor?:NativeCaptureActor): QueueState {
  return {
    pending: snapshot.pending.length,
    blocked: snapshot.pending.filter((mutation) => (
      !activeBusinessId
      || mutation.businessId !== activeBusinessId
      || (activeBranchId!==undefined&&mutation.branchId!==activeBranchId)
      || (activeActor!==undefined&&!matchesNativeCaptureActor(mutation,activeActor))
      || !isMutationServerReady(mutation)
    )).length,
    failed: snapshot.failed.length,
  };
}

function emptyFlushSummary(snapshot: QueueSnapshot, activeBusinessId: string | null,activeBranchId?:string,activeActor?:NativeCaptureActor): FlushSummary {
  return {
    ...queueStateFromSnapshot(snapshot, activeBusinessId,activeBranchId,activeActor),
    applied: 0,
    received: 0,
    rejected: 0,
    attempted: 0,
  };
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
