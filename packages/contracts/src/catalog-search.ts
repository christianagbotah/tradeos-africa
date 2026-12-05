export interface CatalogSearchFields {
  name: string;
  sku?: string | null;
  unitLabel?: string | null;
  unitCode?: string | null;
}

function normalize(value: string): string {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}
function compactSku(value: string): string {
  return value.replace(/[\s._/-]+/g, "");
}

/** Every typed term must match a real field of this exact item/unit.
 * No fuzzy substitution, automatic cart selection or price mutation.
 */
export function matchesCatalogSearch(item: CatalogSearchFields, query: string): boolean {
  const normalized = normalize(query);
  if (!normalized) return true;
  const fields = [item.name, item.sku ?? "", item.unitLabel ?? "", item.unitCode ?? ""].map(normalize);
  const sku = compactSku(fields[1] ?? "");
  return normalized.split(/\s+/).every(term => {
    const code = compactSku(term);
    return fields.some(value => value.includes(term)) || (code.length >= 2 && sku.includes(code));
  });
}
