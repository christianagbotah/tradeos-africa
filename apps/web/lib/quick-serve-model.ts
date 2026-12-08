import type { SellableItem } from "./catalog-read-model";

/** Device-local favourites are isolated to the active business and branch. */
export function quickServeStorageKey(businessId: string, branchId: string): string {
  if (!businessId || !branchId) throw new Error("Quick Serve requires an active business and branch.");
  return "tradeos.quick-serve.favourites.v1:" + encodeURIComponent(businessId) + ":" + encodeURIComponent(branchId);
}

export function cleanQuickServeFavourites(value: unknown, validKeys: ReadonlySet<string>): string[] {
  if (!Array.isArray(value)) return [];
  const selected = new Set<string>();
  for (const key of value) {
    if (typeof key !== "string" || !validKeys.has(key)) continue;
    selected.add(key);
    if (selected.size >= 30) break;
  }
  return [...selected];
}

/** Prefer a branch's pinned food tiles; otherwise show prepared food first. */
export function quickServeTiles(items: readonly SellableItem[], pinnedKeys: readonly string[]): SellableItem[] {
  const pinned = new Set(pinnedKeys);
  const order = new Map(pinnedKeys.map((key, index) => [key, index]));
  return [...items].sort((a, b) => {
    const pin = Number(pinned.has(b.key)) - Number(pinned.has(a.key));
    if (pin !== 0) return pin;
    if (pinned.has(a.key) && pinned.has(b.key)) {
      const orderDifference = (order.get(a.key) ?? 0) - (order.get(b.key) ?? 0);
      if (orderDifference !== 0) return orderDifference;
    }
    const prepared = Number(b.kind === "PREPARED_PRODUCT") - Number(a.kind === "PREPARED_PRODUCT");
    return prepared || a.name.localeCompare(b.name) || a.unitLabel.localeCompare(b.unitLabel);
  });
}

/**
 * A single food can have several configured sale units: small waakye, standard
 * waakye and large waakye, each with its own catalog-approved price.
 * A group is one itemId; different items are never combined by similar names.
 * Group order is inherited from the pinned/prepared-item projection.
 */
export interface QuickServeGroup {
  itemId: string;
  name: string;
  options: SellableItem[];
}

export function quickServeGroups(
  items: readonly SellableItem[], pinnedKeys: readonly string[],
): QuickServeGroup[] {
  const pinned = new Set(pinnedKeys);
  const groups = new Map<string, QuickServeGroup>();
  for (const item of quickServeTiles(items, pinnedKeys)) {
    const previous = groups.get(item.itemId);
    if (previous) previous.options.push(item);
    else groups.set(item.itemId, { itemId: item.itemId, name: item.name, options: [item] });
  }
  for (const group of groups.values()) {
    group.options.sort((a, b) => {
      const pinnedFirst = Number(pinned.has(b.key)) - Number(pinned.has(a.key));
      return pinnedFirst || a.priceMinor - b.priceMinor ||
        a.unitLabel.localeCompare(b.unitLabel) || a.key.localeCompare(b.key);
    });
  }
  return [...groups.values()];
}

export const QUICK_SERVE_GROUP_PAGE=24;
/** All exact matches remain reachable; expand in bounded groups without
 * splitting a product's distinct priced units across pages. */
export function visibleQuickServeGroups(groups:readonly QuickServeGroup[],requested:number){
 const limit=Number.isSafeInteger(requested)&&requested>0?requested:QUICK_SERVE_GROUP_PAGE;
 return {groups:groups.slice(0,limit),total:groups.length,hasMore:groups.length>limit};
}
