import {UnitConverter,UnitConversionError} from "@tradeos/domain";
import {quantityUnits} from "../commerce/valuation.js";
import type {DatabaseClient} from "../db.js";
import type {MarketplaceStockChange} from "@tradeos/contracts";
type Scope={id:string;business_id:string;branch_id:string};
type Selection={unitId:string;quantity:number};
type StockUnit={id:string;item_id:string;unit_code:string;stock_unit_code:string|null;track_stock:boolean;kind:string;has_recipe:boolean};
type Basis={itemId:string;unit:string;available:bigint;needed:(q:number)=>bigint};
export class MarketplaceStockConflict extends Error {
 constructor(readonly stockChanges:MarketplaceStockChange[]){super("Stock changed. Your cart must be reviewed before submitting again.");}
}
function decimal(value:string):bigint{
 if(!/^\d+(\.\d{1,8})?$/.test(value))return 0n;
 const [whole,fraction=""]=value.split(".");return BigInt(whole!)*100000000n+BigInt(fraction.padEnd(8,"0"));
}
export function stockDecimal(n:bigint){return (n/100000000n).toString()+"."+(n%100000000n).toString().padStart(8,"0");}
function maxOrderable(basis:Basis,remaining:bigint){
 // Match the sale journal's eight-decimal rounding for each requested unit.
 // Never expose raw stock-unit quantities or internal identifiers publicly.
 let lo=0,hi=99;
 while(lo<hi){const mid=Math.ceil((lo+hi)/2);let n:bigint;try{n=basis.needed(mid);}catch{hi=mid-1;continue;}
  if(n>0n&&n<=remaining)lo=mid;else hi=mid-1;}
 return lo;
}
async function bases(c:DatabaseClient,s:Scope,unitIds:string[],lock:boolean){
 if(lock){
  await c.query(`SELECT i.id FROM catalog_items i WHERE i.business_id=$1 AND i.id IN
   (SELECT u.item_id FROM marketplace_storefront_units u WHERE u.storefront_id=$2 AND u.business_id=$1 AND u.id=ANY($3::uuid[]))
   ORDER BY i.id FOR UPDATE`,[s.business_id,s.id,unitIds]);
 }
 const rows=await c.query<StockUnit>(`SELECT u.id,i.id AS item_id,u.unit_code,i.stock_unit_code,i.track_stock,i.kind,
   EXISTS(SELECT 1 FROM consumption_definitions cd WHERE cd.business_id=i.business_id AND cd.output_item_id=i.id) AS has_recipe
   FROM marketplace_storefront_units u JOIN catalog_items i ON i.id=u.item_id AND i.business_id=u.business_id AND i.is_active AND i.kind=u.item_kind AND i.name=u.item_name
   JOIN catalog_item_units cu ON cu.item_id=i.id AND cu.business_id=i.business_id AND cu.unit_code=u.unit_code AND cu.can_sell AND cu.unit_label=u.unit_label AND cu.default_sale_price_minor=u.price_minor
   WHERE u.storefront_id=$1 AND u.business_id=$2 AND u.id=ANY($3::uuid[]) ORDER BY u.id`,[s.id,s.business_id,unitIds]);
 const result=new Map<string,Basis>(),cache=new Map<string,{converter:UnitConverter;available:bigint}>();
 for(const row of rows.rows){
  if(row.kind!=="PRODUCT"||!row.track_stock||!row.stock_unit_code||row.has_recipe)continue;
  let item=cache.get(row.item_id);
   if(!item){
    const rules=await c.query<{from_unit_code:string;to_unit_code:string;factor:string}>("SELECT from_unit_code,to_unit_code,factor FROM item_unit_conversions WHERE item_id=$1 ORDER BY from_unit_code,to_unit_code",[row.item_id]);
    const balance=await c.query<{quantity:string}>(`SELECT GREATEST(COALESCE(sum(quantity_delta),0)-marketplace_active_stock_holds($1,$2,$3,$4),0)::numeric(24,8)::text AS quantity
      FROM inventory_movements WHERE business_id=$1 AND branch_id=$2 AND item_id=$3 AND stock_unit_code=$4 AND location_type='AVAILABLE'`,[s.business_id,s.branch_id,row.item_id,row.stock_unit_code]);
    let converter:UnitConverter;try{converter=new UnitConverter(rules.rows.map(x=>({from:x.from_unit_code,to:x.to_unit_code,factor:Number(x.factor)})));}catch(e){if(e instanceof UnitConversionError)continue;throw e;}
    item={converter,available:decimal(balance.rows[0]?.quantity??"0")};
    cache.set(row.item_id,item);
   }
   const converter=item.converter,stockUnit=row.stock_unit_code;
   const needed=(q:number)=>quantityUnits(converter.convert(q,row.unit_code,stockUnit));
   try{if(needed(1)<=0n)continue;}catch(e){if(e instanceof UnitConversionError||e instanceof Error&&e.message==="Unsafe stock quantity")continue;throw e;}
   result.set(row.id,{itemId:row.item_id,unit:stockUnit,available:item.available,needed});
 }
 return result;
}
export async function publicStockAvailability(c:DatabaseClient,s:Scope,unitIds:string[]){
 const map=await bases(c,s,unitIds,false);
 return new Map(unitIds.map(id=>{const basis=map.get(id);return [id,basis?maxOrderable(basis,basis.available):null] as const;}));
}
export async function planPickupStock(c:DatabaseClient,s:Scope,requested:Selection[]){
 const map=await bases(c,s,requested.map(l=>l.unitId),true);
 const remaining=new Map<string,bigint>(),planned=new Map<string,{itemId:string;unit:string;quantity:bigint}>(),changes:MarketplaceStockChange[]=[];
 for(const l of requested){
  const basis=map.get(l.unitId);
  if(!basis){changes.push({unitId:l.unitId,availableQuantity:0,reason:"UNVERIFIED"});continue;}
  const key=basis.itemId+":"+basis.unit,available=remaining.get(key)??basis.available;
  const max=maxOrderable(basis,available),accepted=Math.min(l.quantity,max);
  if(accepted<l.quantity)changes.push({unitId:l.unitId,availableQuantity:max,reason:"INSUFFICIENT_STOCK"});
  if(accepted>0){
   const used=basis.needed(accepted);
   remaining.set(key,available-used);
   planned.set(key,{itemId:basis.itemId,unit:basis.unit,quantity:(planned.get(key)?.quantity??0n)+used});
  }
 }
 if(changes.length)throw new MarketplaceStockConflict(changes);
 return [...planned.values()];
}
