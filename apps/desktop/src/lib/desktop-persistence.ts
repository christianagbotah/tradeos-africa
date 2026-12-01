/**
 * Desktop persistence layer.
 *
 * Wraps the offline queue + workspace selection + commerce cache (catalog /
 * inventory) over a `StringStorage` backend. In browser dev mode the backend
 * is `localStorage`; in a Tauri native bundle it is the Tauri store plugin
 * (loaded lazily by session-store.ts).
 *
 * This module is the desktop analogue of `apps/mobile/src/storage.ts`. The
 * queue storage implements `QueueSnapshotStorage` from
 * `@tradeos/client-core/sync-runtime` so the canonical `OfflineMutationQueue`
 * can drive durable sync.
 */

import {
  isPersistedQueueSnapshot,type QueueSnapshot,type QueueSnapshotStorage,
} from "@tradeos/client-core/sync-runtime";
import {parseDocumentRequestMarker,uuid,type DocumentRequestMarker} from "./commercial-documents.js";
import type {
  DesktopCatalogItem,
  DesktopInventoryItem,
} from "./desktop-api-client.js";

/** Async string storage interface (mirrors mobile's StringStorage). */
export interface StringStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

const DEVICE_KEY = "tradeos.desktop.device.v1";
const WORKSPACE_KEY = "tradeos.desktop.workspace.v1";
const QUEUE_KEY = "tradeos.desktop.queue.v1";
const CATALOG_CACHE_PREFIX = "tradeos.desktop.catalog.v1";
const INVENTORY_CACHE_PREFIX = "tradeos.desktop.inventory.v1";

/** Workspace selection — active business + branch. */
export interface WorkspaceSelection {
  businessId: string;
  branchId: string;
}

/** Catalog cache snapshot for offline commerce projection. */
export interface DesktopCatalogCache {
  fetchedAt: string;
  items: DesktopCatalogItem[];
}

/** Inventory cache snapshot for offline commerce projection. */
export interface DesktopInventoryCache {
  fetchedAt: string;
  items: DesktopInventoryItem[];
}

/** Error thrown when the offline queue data is corrupt on disk. */
export class QueueStorageCorruptError extends Error {
  constructor() {
    super("TradeOS desktop offline queue data is corrupt. The stored data was preserved for recovery.");
    this.name = "QueueStorageCorruptError";
  }
}

/** Desktop persistence — device key, workspace selection, commerce cache. */
export class DesktopPersistence {
  private deviceKeyFlight:Promise<string>|null=null;
  constructor(
    private readonly plain: StringStorage,
    private readonly createUuid: () => string,
  ) {}

  async getOrCreateDeviceKey(): Promise<string> {
    if(this.deviceKeyFlight)return this.deviceKeyFlight;
    const flight=this.resolveDeviceKey();this.deviceKeyFlight=flight;
    try{return await flight;}finally{if(this.deviceKeyFlight===flight)this.deviceKeyFlight=null;}
  }
  private async resolveDeviceKey():Promise<string>{
    const existing=await this.plain.getItem(DEVICE_KEY);
    if(existing!==null){
      if(!existing.trim()||existing.trim()!==existing)throw Error("Stored desktop device identity is invalid. Preserve local records and request recovery.");
      return existing;
    }
    const raw=await this.plain.getItem(QUEUE_KEY);
    if(raw==="")throw new QueueStorageCorruptError();
    const snapshot=await new AsyncQueueSnapshotStorage(this.plain).load();
    if(snapshot&&(snapshot.pending.length||snapshot.failed.length))throw Error("Device identity is missing while transaction evidence exists. Do not create a replacement device key.");
    const id=this.createUuid();
    if(!id||id.trim()!==id||!id.trim())throw Error("Device identity could not be generated.");
    const created="desktop-"+id;
    await this.plain.setItem(DEVICE_KEY,created);
    if(await this.plain.getItem(DEVICE_KEY)!==created)throw Error("Device identity could not be durably verified.");
    return created;
  }

  private documentRequestKey(businessId:string,branchId:string){
    if(!uuid(businessId)||!uuid(branchId))throw Error("Invalid request evidence scope.");
    return "tradeos.desktop.document-request.v1:"+businessId+":"+branchId;
  }
  async loadDocumentRequest(businessId:string,branchId:string):Promise<DocumentRequestMarker|null>{
    const raw=await this.plain.getItem(this.documentRequestKey(businessId,branchId));return raw===null?null:parseDocumentRequestMarker(raw);
  }
  async saveDocumentRequest(businessId:string,branchId:string,marker:DocumentRequestMarker){
    const key=this.documentRequestKey(businessId,branchId),value=JSON.stringify(parseDocumentRequestMarker(JSON.stringify(marker)));
    const old=await this.plain.getItem(key);
    if(old!==null&&old!==value)throw Error("An earlier document request requires recovery.");
    await this.plain.setItem(key,value);
    if(await this.plain.getItem(key)!==value)throw Error("Original document request could not be durably recorded.");
  }
  async clearConfirmedDocumentRequest(businessId:string,branchId:string,requestId:string){
    const key=this.documentRequestKey(businessId,branchId),old=await this.loadDocumentRequest(businessId,branchId);
    if(old?.requestId!==requestId)throw Error("Original document reference changed.");
    await this.plain.removeItem(key);
    if(await this.plain.getItem(key)!==null)throw Error("Document request evidence could not be finalized.");
  }
  async loadWorkspaceSelection(): Promise<WorkspaceSelection | null> {
    const raw = await this.plain.getItem(WORKSPACE_KEY);
    if (!raw) return null;
    try {
      const parsed: unknown = JSON.parse(raw);
      return isWorkspaceSelection(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  async saveWorkspaceSelection(selection: WorkspaceSelection): Promise<void> {
    await this.plain.setItem(WORKSPACE_KEY, JSON.stringify(selection));
  }

  async clearWorkspaceSelection(): Promise<void> {
    await this.plain.removeItem(WORKSPACE_KEY);
  }

  async loadCatalogCache(businessId: string): Promise<DesktopCatalogCache | null> {
    return readDisposableCache(await this.plain.getItem(cacheKey(CATALOG_CACHE_PREFIX, businessId)), isCatalogCache);
  }

  async saveCatalogCache(businessId: string, snapshot: DesktopCatalogCache): Promise<void> {
    if (!isCatalogCache(snapshot)) throw new Error("Catalog cache snapshot is invalid.");
    await this.plain.setItem(cacheKey(CATALOG_CACHE_PREFIX, businessId), JSON.stringify(snapshot));
  }

  async loadInventoryCache(businessId: string, branchId: string): Promise<DesktopInventoryCache | null> {
    return readDisposableCache(
      await this.plain.getItem(cacheKey(INVENTORY_CACHE_PREFIX, businessId, branchId)),
      isInventoryCache,
    );
  }

  async saveInventoryCache(businessId: string, branchId: string, snapshot: DesktopInventoryCache): Promise<void> {
    if (!isInventoryCache(snapshot)) throw new Error("Inventory cache snapshot is invalid.");
    await this.plain.setItem(cacheKey(INVENTORY_CACHE_PREFIX, businessId, branchId), JSON.stringify(snapshot));
  }
}

/** QueueSnapshotStorage implementation backed by a StringStorage. */
export class AsyncQueueSnapshotStorage implements QueueSnapshotStorage {
  constructor(private readonly plain: StringStorage) {}

  async load(): Promise<QueueSnapshot | null> {
    const raw = await this.plain.getItem(QUEUE_KEY);
    if (raw === null) return null;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!isPersistedQueueSnapshot(parsed)) throw new QueueStorageCorruptError();
      return parsed;
    } catch (error) {
      if (error instanceof QueueStorageCorruptError) throw error;
      throw new QueueStorageCorruptError();
    }
  }

  async save(snapshot: QueueSnapshot): Promise<void> {
    if (!isPersistedQueueSnapshot(snapshot)) throw new QueueStorageCorruptError();
    // Never overwrite unreadable evidence, even through a direct save call.
    await this.load();
    await this.plain.setItem(QUEUE_KEY, JSON.stringify(snapshot));
  }
}

// ---------------------------------------------------------------------------
// localStorage-backed StringStorage (browser dev mode)
// ---------------------------------------------------------------------------

/** StringStorage backed by `window.localStorage`. Browser dev mode only. */
export class LocalStorageStringStorage implements StringStorage {
  constructor(private readonly storage: Storage) {}

  async getItem(key: string): Promise<string | null> {
    return this.storage.getItem(key);
  }

  async setItem(key: string, value: string): Promise<void> {
    this.storage.setItem(key, value);
  }

  async removeItem(key: string): Promise<void> {
    this.storage.removeItem(key);
  }
}

/** Resolve the best available StringStorage for the current runtime. */
export function resolveStringStorage(): StringStorage {
  if (typeof window !== "undefined" && window.localStorage) {
    return new LocalStorageStringStorage(window.localStorage);
  }
  return new MemoryStringStorage();
}

/** In-memory StringStorage fallback (tests, SSR, no-DOM environments). */
export class MemoryStringStorage implements StringStorage {
  readonly values = new Map<string, string>();
  async getItem(key: string): Promise<string | null> {
    return this.values.get(key) ?? null;
  }
  async setItem(key: string, value: string): Promise<void> {
    this.values.set(key, value);
  }
  async removeItem(key: string): Promise<void> {
    this.values.delete(key);
  }
}

// ---------------------------------------------------------------------------
// Validators
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isWorkspaceSelection(value: unknown): value is WorkspaceSelection {
  return isRecord(value)
    && typeof value.businessId === "string" && value.businessId.length > 0
    && typeof value.branchId === "string" && value.branchId.length > 0;
}

function readDisposableCache<T>(raw: string | null, validate: (value: unknown) => value is T): T | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return validate(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function isCatalogCache(value: unknown): value is DesktopCatalogCache {
  return isRecord(value) && isIsoDate(value.fetchedAt) && Array.isArray(value.items);
}

function isInventoryCache(value: unknown): value is DesktopInventoryCache {
  return isRecord(value) && isIsoDate(value.fetchedAt) && Array.isArray(value.items);
}

function isIsoDate(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

function cacheKey(prefix: string, ...scope: string[]): string {
  return `${prefix}:${scope.join(":")}`;
}
