import type { QueuedMutation } from "@tradeos/client-core/sync-runtime";
import type { MobileCatalogItem, MobileInventoryItem } from "./api-client";

export type MobileImmediatePaymentMethod = "CASH" | "MOMO" | "CARD" | "BANK" | "OTHER" | "ELECTRONIC";

export type MobileSellableItem = {
  key: string;
  itemId: string;
  name: string;
  sku: string | null;
  kind: "PRODUCT" | "SERVICE" | "PREPARED_PRODUCT";
  unitCode: string;
  unitLabel: string;
  priceMinor: number;
  trackStock: boolean;
  stockUnitCode: string | null;
  availableStock: number | null;
  stockPerSaleUnit?:number|null;
};

export type MobileCartLine = MobileSellableItem & { quantity: number };

export type MobileSaleMutationInput = {
  clientId: string;
  clientMutationId: string;
  businessId: string;
  branchId: string;
  currencyCode: string;
  paymentMethod: MobileImmediatePaymentMethod;
  occurredAt: string;
  cart: readonly MobileCartLine[];
};

const immediatePayments = new Set<MobileImmediatePaymentMethod>(["CASH", "MOMO", "CARD", "BANK", "OTHER","ELECTRONIC"]);

/** Inventory availability is a last-known stock-unit hint, not a stock
 * reservation or an authorization to post a sale. Old API responses without
 * reservation fields remain compatible; incomplete evidence is unknown. */
export function lastKnownSellableStock(row:MobileInventoryItem|undefined,stockUnit:string|null):number|null{
 if(!row||!stockUnit||row.stockUnitCode!==stockUnit||!Number.isFinite(row.available))return null;
 if(row.reservedForPickup===undefined&&row.sellableAvailable===undefined)return row.available;
 if(typeof row.reservedForPickup!=="number"||!Number.isFinite(row.reservedForPickup)||row.reservedForPickup<0||
    typeof row.sellableAvailable!=="number"||!Number.isFinite(row.sellableAvailable)||
    row.sellableAvailable!==Math.max(0,row.available-row.reservedForPickup))return null;
 return row.sellableAvailable;
}

export function projectSellableItems(catalog: readonly MobileCatalogItem[], inventory: readonly MobileInventoryItem[]): MobileSellableItem[] {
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
      priceMinor: unit.defaultSalePriceMinor!,
      trackStock: item.trackStock,
      stockUnitCode: item.stockUnitCode,
      stockPerSaleUnit: item.trackStock ? stockFactor(item,unit.code) : null,
      availableStock: item.trackStock ? lastKnownSellableStock(inventoryByItem.get(item.id),item.stockUnitCode) : null,
    })));
}

// Match words across the item and its selling unit, not just within one field.
// Keep the original item/unit identity and price intact; searching never
// modifies the cart or automatically chooses a substitute.
function normalizeSearch(value: string): string {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}
function compactSku(value: string): string {
  return value.replace(/[\s._/-]+/g, "");
}
export function filterSellableItems(items: readonly MobileSellableItem[], query: string): MobileSellableItem[] {
  const normalized = normalizeSearch(query);
  if (!normalized) return [...items];
  const terms = normalized.split(/\s+/);
  return items.filter((item) => {
    const fields = [item.name, item.sku ?? "", item.unitLabel, item.unitCode].map(normalizeSearch);
    const sku = compactSku(fields[1] ?? "");
    return terms.every(term => {
      const code = compactSku(term);
      return fields.some(value => value.includes(term)) ||
        (code.length >= 2 && sku.includes(code));
    });
  });
}

/** Resolve product-specific selling-unit conversion, including reciprocal paths. */
function stockFactor(item:MobileCatalogItem,from:string):number|null{
 const to=item.stockUnitCode;if(!to)return null;
 const graph=new Map<string,Array<{unit:string;factor:number}>>();
 for(const r of item.conversions){
  if(!Number.isFinite(r.factor)||r.factor<=0)return null;
  for(const [a,b,f] of [[r.fromUnitCode,r.toUnitCode,r.factor],[r.toUnitCode,r.fromUnitCode,1/r.factor]] as const){
   const edges=graph.get(a)??[];edges.push({unit:b,factor:f});graph.set(a,edges);
  }
 }
 const known=new Map([[from,1]]),queue=[from];
 while(queue.length){
  const unit=queue.shift()!,factor=known.get(unit)!;
  for(const edge of graph.get(unit)??[]){
   const f=factor*edge.factor,prior=known.get(edge.unit);
   if(!Number.isFinite(f)||f<=0)return null;
   if(prior!==undefined){if(Math.abs(prior-f)>1e-9*Math.max(prior,f))return null;continue;}
   known.set(edge.unit,f);queue.push(edge.unit);
  }
 }
 return known.get(to)??null;
}
function factorFor(item:MobileSellableItem):number|null{
 if(!item.stockUnitCode)return null;
 const f=item.stockPerSaleUnit===undefined&&item.unitCode===item.stockUnitCode?1:item.stockPerSaleUnit;
 return typeof f==="number"&&Number.isFinite(f)&&f>0?f:null;
}
/** All quantities for an item share one stock pool, even when selling different units.
 * Missing tracked-stock evidence fails closed; non-stock services remain sellable. */
export function cartStockError(cart:readonly MobileCartLine[],fresh?:readonly MobileSellableItem[]):string|null{
 const demand=new Map<string,{used:number;available:number;name:string;unit:string}>();
 for(const l of cart){
  const item=fresh?fresh.find(x=>x.key===l.key&&x.itemId===l.itemId&&x.unitCode===l.unitCode):l;
  if(!item)return l.name+" is no longer available for sale. Refresh the catalog.";
  if(!item.trackStock)continue;
  const f=factorFor(item),a=item.availableStock;
  if(f===null||a===null||!Number.isFinite(a))return item.name+": stock cannot be verified. Refresh stock before selling.";
  const used=l.quantity*f;
  if(!Number.isFinite(used)||used<=0)return item.name+": invalid stock quantity.";
  const old=demand.get(item.itemId),available=Math.min(old?.available??a,a),total=(old?.used??0)+used;
  if(total>available+1e-9||available<=0)return item.name+": only "+Math.max(0,available)+" "+item.stockUnitCode+" available. Reduce the quantity.";
  demand.set(item.itemId,{used:total,available,name:item.name,unit:item.stockUnitCode!});
 }
 return null;
}
function requireStock(cart:readonly MobileCartLine[]){const error=cartStockError(cart);if(error)throw new Error(error);}
/** Standard and Quick Serve both prevent adding unavailable stock. */
export function canAddPosItem(item: MobileSellableItem, canSell: boolean, checkoutBusy: boolean, quickServe: boolean): boolean {
  return canSell && !checkoutBusy && cartStockError([{...item,quantity:1}])===null;
}

export function addCartItem(cart: readonly MobileCartLine[], item: MobileSellableItem): MobileCartLine[] {
  assertSellable(item);
  const existing = cart.find((line) => line.key === item.key);
  const next=existing?cart.map(line=>line.key===item.key?{...line,...item,quantity:line.quantity+1}:line):[...cart,{...item,quantity:1}];
  requireStock(next);return next;
}

export function setCartQuantity(cart: readonly MobileCartLine[], key: string, quantity: number): MobileCartLine[] {
  assertQuantity(quantity);
  if (!cart.some((line) => line.key === key)) throw new Error("Cart line was not found.");
  const next=cart.map(line=>line.key===key?{...line,quantity}:line);
  const old=cart.find(l=>l.key===key)!;if(quantity>old.quantity)requireStock(next);return next;
}

export function removeCartLine(cart: readonly MobileCartLine[], key: string): MobileCartLine[] {
  return cart.filter((line) => line.key !== key);
}

export function displayCartTotalMinor(cart: readonly MobileCartLine[]): number {
  return cart.reduce((sum, line) => sum + Math.round(line.priceMinor * line.quantity), 0);
}

/** Cached prices are review expectations, never authority to set server prices.
 * Reject invalid or overflowing cart previews before creating a mutation. */
export function validMobileCartPreview(cart:readonly MobileCartLine[]):boolean{
 return cart.length>0&&cart.every(l=>Number.isSafeInteger(l.priceMinor)&&l.priceMinor>=0&&Number.isFinite(l.quantity)&&l.quantity>0&&Number.isSafeInteger(Math.round(l.priceMinor*l.quantity)))&&Number.isSafeInteger(displayCartTotalMinor(cart));
}
export function buildSaleMutation(input: MobileSaleMutationInput): QueuedMutation & {
  payload: {
    currencyCode: string;
    paymentMethod: Exclude<MobileImmediatePaymentMethod,"ELECTRONIC">;
    paymentProvider?:"HUBTEL";
    lines: Array<{ itemId: string; saleUnitCode: string; quantity: number;expectedUnitPriceMinor:number }>;
  };
} {
  if (input.cart.length === 0) throw new Error("Add at least one item before charging.");
  if (!immediatePayments.has(input.paymentMethod)) throw new Error("Payment method is not supported by mobile checkout.");
  if (!/^[A-Z]{3}$/.test(input.currencyCode.toUpperCase())) throw new Error("Currency must be a three-letter code.");
  for (const line of input.cart) {
    assertQuantity(line.quantity);
    if (!line.itemId.trim() || !line.unitCode.trim()) throw new Error("Every sale line needs an item and sale unit.");
  }

  requireStock(input.cart);
  if(!validMobileCartPreview(input.cart))throw new Error("Review item prices and quantities before recording the sale.");
  return {
    clientId: input.clientId,
    clientMutationId: input.clientMutationId,
    businessId: input.businessId,
    branchId: input.branchId,
    mutationType: "SALE_CREATE",
    occurredAt: input.occurredAt,
    payload: {
      currencyCode: input.currencyCode.toUpperCase(),
      paymentMethod: input.paymentMethod==="ELECTRONIC"?"MOMO":input.paymentMethod,
      ...(input.paymentMethod==="ELECTRONIC"?{paymentProvider:"HUBTEL" as const}:{}),
      lines: input.cart.map((line) => ({
        itemId: line.itemId,
        saleUnitCode: line.unitCode,
        quantity: line.quantity,
        expectedUnitPriceMinor:line.priceMinor,
      })),
    },
  };
}

function assertQuantity(quantity: number): void {
  if (!Number.isFinite(quantity)) throw new Error("Quantity must be a valid finite number.");
  if (quantity <= 0) throw new Error("Quantity must be greater than zero.");
}

function assertSellable(item: MobileSellableItem): void {
  if (!item.itemId.trim() || !item.unitCode.trim()) throw new Error("Item and sale unit are required.");
  if (!Number.isSafeInteger(item.priceMinor) || item.priceMinor < 0) throw new Error("Display price must be a non-negative integer in minor currency units.");
}

/**
 * Native Quick Serve mirrors the web food grouping without mixing two catalog
 * items that happen to share a name. Each option is an independently priced
 * sale unit; server-side SALE_CREATE always decides final authoritative price.
 */
export type MobileQuickServeGroup = {
  itemId: string;
  name: string;
  options: MobileSellableItem[];
};
export function groupMobileQuickServeItems(
  items: readonly MobileSellableItem[],
): MobileQuickServeGroup[] {
  const sorted = [...items].sort((a, b) => {
    const prepared = Number(b.kind === "PREPARED_PRODUCT") -
      Number(a.kind === "PREPARED_PRODUCT");
    return prepared || a.name.localeCompare(b.name) || a.key.localeCompare(b.key);
  });
  const groups = new Map<string, MobileQuickServeGroup>();
  for (const item of sorted) {
    const existing = groups.get(item.itemId);
    if (existing) existing.options.push(item);
    else groups.set(item.itemId, { itemId: item.itemId, name: item.name, options: [item] });
  }
  for (const group of groups.values()) {
    group.options.sort((a, b) => a.priceMinor - b.priceMinor ||
      a.unitLabel.localeCompare(b.unitLabel) || a.key.localeCompare(b.key));
  }
  return [...groups.values()];
}

/** Progressive disclosure without a silent catalog limit. Keep all price
 * options for a product together; expanding never splits a product group. */
export const QUICK_SERVE_PAGE_SIZE = 30;
export function visibleQuickServeGroups(items: readonly MobileSellableItem[], requestedLimit=QUICK_SERVE_PAGE_SIZE) {
  const limit=Number.isSafeInteger(requestedLimit)&&requestedLimit>=QUICK_SERVE_PAGE_SIZE
    ? requestedLimit : QUICK_SERVE_PAGE_SIZE;
  const groups=groupMobileQuickServeItems(items);
  return {groups:groups.slice(0,limit),totalGroups:groups.length,hasMore:groups.length>limit};
}
