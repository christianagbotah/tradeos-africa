import {UnitConverter,UnitConversionError} from "@tradeos/domain";
import {quantityUnits} from "../commerce/valuation.js";
import type {DatabaseClient} from "../db.js";
import type {MarketplaceStockChange} from "@tradeos/contracts";
import {recipeRequirements,type RecipeBasis,type Requirement} from "./recipe-capacity.js";
type Scope={id:string;business_id:string;branch_id:string};
type Selection={unitId:string;quantity:number};
type StockUnit={id:string;item_id:string;unit_code:string;stock_unit_code:string|null;track_stock:boolean;kind:string;has_recipe:boolean};
type Basis={recipeOutputId?:string;available:Map<string,bigint>;needed:(q:number)=>Requirement[]|null};
const key=(i:string,u:string)=>i+":"+u;
export class MarketplaceStockConflict extends Error {
 constructor(readonly stockChanges:MarketplaceStockChange[]){super("Stock changed. Your cart must be reviewed before submitting again.");}
}
function decimal(value:string):bigint{
 if(!/^\d+(\.\d{1,8})?$/.test(value))return 0n;
 const [whole,fraction=""]=value.split(".");return BigInt(whole!)*100000000n+BigInt(fraction.padEnd(8,"0"));
}
export function stockDecimal(n:bigint){return (n/100000000n).toString()+"."+(n%100000000n).toString().padStart(8,"0");}
function maxOrderable(basis:Basis,remaining:ReadonlyMap<string,bigint>){
 let lo=0,hi=99;
 while(lo<hi){const mid=Math.ceil((lo+hi)/2),needs=basis.needed(mid);
  if(needs&&needs.every(n=>n.quantity<=(remaining.get(key(n.itemId,n.unit))??basis.available.get(key(n.itemId,n.unit))??0n)))lo=mid;else hi=mid-1;}
 return lo;
}
export function recipePickupEnabled(){return process.env.TRADEOS_MARKETPLACE_RECIPE_PICKUP_ENABLED==="true";}
/** Lock the entire physical stock set in the same deterministic order as POS.
 * Re-read the recipe graph after locking its output rows; never acquire newly
 * discovered locks out of order. Recipe writers serialize on those output rows. */
export async function lockPickupCatalog(c:DatabaseClient,s:Scope,unitIds:string[],additional:string[]=[]){
 const affected=async()=> (await c.query<{id:string}>(`WITH outputs AS (
 SELECT DISTINCT u.item_id FROM marketplace_storefront_units u WHERE u.storefront_id=$2 AND u.business_id=$1 AND u.id=ANY($3::uuid[])
 ), ids AS (
 SELECT item_id AS id FROM outputs UNION SELECT unnest($4::uuid[]) UNION
 SELECT cc.component_item_id FROM outputs o JOIN LATERAL (
 SELECT cd.id FROM consumption_definitions cd WHERE cd.business_id=$1 AND cd.output_item_id=o.item_id ORDER BY cd.updated_at DESC,cd.id LIMIT 1
 ) latest ON true JOIN consumption_components cc ON cc.definition_id=latest.id
 ) SELECT i.id FROM ids JOIN catalog_items i ON i.id=ids.id AND i.business_id=$1 ORDER BY i.id`,[s.business_id,s.id,unitIds,additional])).rows.map(x=>x.id);
 const before=await affected();
 await c.query("SELECT id FROM catalog_items WHERE business_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE",[s.business_id,before]);
 const after=await affected();
 if(before.join(",")!==after.join(","))throw new MarketplaceStockConflict(unitIds.map(unitId=>({unitId,availableQuantity:0,reason:"UNVERIFIED"})));
}
async function bases(c:DatabaseClient,s:Scope,unitIds:string[],lock:boolean){
 if(lock)await lockPickupCatalog(c,s,unitIds);
 const rows=await c.query<StockUnit>(`SELECT u.id,i.id AS item_id,u.unit_code,i.stock_unit_code,i.track_stock,i.kind,
   EXISTS(SELECT 1 FROM consumption_definitions cd WHERE cd.business_id=i.business_id AND cd.output_item_id=i.id) AS has_recipe
   FROM marketplace_storefront_units u JOIN catalog_items i ON i.id=u.item_id AND i.business_id=u.business_id AND i.is_active AND i.kind=u.item_kind AND i.name=u.item_name
   JOIN catalog_item_units cu ON cu.item_id=i.id AND cu.business_id=i.business_id AND cu.unit_code=u.unit_code AND cu.can_sell AND cu.unit_label=u.unit_label AND cu.default_sale_price_minor=u.price_minor
   WHERE u.storefront_id=$1 AND u.business_id=$2 AND u.id=ANY($3::uuid[]) ORDER BY u.id`,[s.id,s.business_id,unitIds]);
 const result=new Map<string,Basis>(),converters=new Map<string,UnitConverter|null>(),balances=new Map<string,bigint>();
 async function converter(itemId:string){
  if(converters.has(itemId))return converters.get(itemId)??null;
  const rules=await c.query<{from_unit_code:string;to_unit_code:string;factor:string}>("SELECT from_unit_code,to_unit_code,factor FROM item_unit_conversions WHERE business_id=$1 AND item_id=$2 ORDER BY from_unit_code,to_unit_code",[s.business_id,itemId]);
  let value:UnitConverter|null;try{value=new UnitConverter(rules.rows.map(x=>({from:x.from_unit_code,to:x.to_unit_code,factor:Number(x.factor)})));}catch(e){if(!(e instanceof UnitConversionError))throw e;value=null;}
  converters.set(itemId,value);return value;
 }
 async function balance(itemId:string,unit:string){
  const k=key(itemId,unit),cached=balances.get(k);if(cached!==undefined)return cached;
  const q=await c.query<{quantity:string}>(`SELECT GREATEST(COALESCE(sum(quantity_delta),0)-marketplace_active_stock_holds($1,$2,$3,$4),0)::numeric(24,8)::text AS quantity
    FROM inventory_movements WHERE business_id=$1 AND branch_id=$2 AND item_id=$3 AND stock_unit_code=$4 AND location_type='AVAILABLE'`,[s.business_id,s.branch_id,itemId,unit]);
  const n=decimal(q.rows[0]?.quantity??"0");balances.set(k,n);return n;
 }
 for(const row of rows.rows){
  if(row.kind==="PRODUCT"&&row.track_stock&&row.stock_unit_code&&!row.has_recipe){
   const conv=await converter(row.item_id);if(!conv)continue;
   const unit=row.stock_unit_code,available=await balance(row.item_id,unit);
   const needed=(q:number):Requirement[]|null=>{try{const n=quantityUnits(conv.convert(q,row.unit_code,unit));return n>0n?[{itemId:row.item_id,unit,quantity:n}]:null;}catch(e){if(e instanceof UnitConversionError||e instanceof Error&&e.message==="Unsafe stock quantity")return null;throw e;}};
   if(needed(1))result.set(row.id,{available:new Map([[key(row.item_id,unit),available]]),needed});
   continue;
  }
  if(!recipePickupEnabled()||row.kind!=="PREPARED_PRODUCT"||!row.has_recipe||row.track_stock)continue;
  const d=(await c.query<{id:string;output_quantity:string;output_unit_code:string}>("SELECT id,output_quantity,output_unit_code FROM consumption_definitions WHERE business_id=$1 AND output_item_id=$2 ORDER BY updated_at DESC,id LIMIT 1",[s.business_id,row.item_id])).rows[0];
  if(!d)continue;
  const components=(await c.query<{component_item_id:string;stock_unit_code:string;quantity_per_output:string;expected_waste_percent:string;eligible:boolean}>(`SELECT cc.component_item_id,cc.stock_unit_code,cc.quantity_per_output,cc.expected_waste_percent,
    COALESCE(i.business_id=$2 AND i.is_active AND i.kind='PRODUCT' AND i.track_stock AND i.stock_unit_code=cc.stock_unit_code AND NOT EXISTS(SELECT 1 FROM consumption_definitions x WHERE x.business_id=$2 AND x.output_item_id=i.id),false) AS eligible
    FROM consumption_components cc LEFT JOIN catalog_items i ON i.id=cc.component_item_id WHERE cc.definition_id=$1 ORDER BY cc.component_item_id LIMIT 51`,[d.id,s.business_id])).rows;
  if(!components.length||components.length>50||components.some(x=>!x.eligible))continue;
  const conv=await converter(row.item_id);if(!conv)continue;
  const basis:RecipeBasis={outputId:row.item_id,outputUnit:d.output_unit_code,outputQuantity:Number(d.output_quantity),saleUnit:row.unit_code,converter:conv,components:[]};
  for(const x of components)basis.components.push({itemId:x.component_item_id,stockUnit:x.stock_unit_code,quantityPerOutput:Number(x.quantity_per_output),wastePercent:Number(x.expected_waste_percent),available:await balance(x.component_item_id,x.stock_unit_code)});
  const needed=(q:number)=>recipeRequirements(basis,q);
  if(needed(1))result.set(row.id,{recipeOutputId:row.item_id,available:new Map(basis.components.map(x=>[key(x.itemId,x.stockUnit),x.available])),needed});
 }
 return result;
}
export async function publicStockAvailability(c:DatabaseClient,s:Scope,unitIds:string[]){
 const map=await bases(c,s,unitIds,false);
 return new Map(unitIds.map(id=>{const basis=map.get(id);return [id,basis?maxOrderable(basis,basis.available):null] as const;}));
}
export async function planPickupStock(c:DatabaseClient,s:Scope,requested:Selection[],alreadyLocked=false){
 const map=await bases(c,s,requested.map(l=>l.unitId),!alreadyLocked);
 const remaining=new Map<string,bigint>(),planned=new Map<string,Requirement>(),changes:MarketplaceStockChange[]=[],recipeOutputs=new Set<string>();
 for(const l of requested){
  const basis=map.get(l.unitId);
  if(!basis){changes.push({unitId:l.unitId,availableQuantity:0,reason:"UNVERIFIED"});continue;}
  const max=maxOrderable(basis,remaining),accepted=Math.min(l.quantity,max);
  if(accepted<l.quantity)changes.push({unitId:l.unitId,availableQuantity:max,reason:"INSUFFICIENT_STOCK"});
  if(accepted>0){
   if(basis.recipeOutputId)recipeOutputs.add(basis.recipeOutputId);
   for(const n of basis.needed(accepted)!){
    const k=key(n.itemId,n.unit),available=remaining.get(k)??basis.available.get(k)??0n;
    remaining.set(k,available-n.quantity);planned.set(k,{...n,quantity:(planned.get(k)?.quantity??0n)+n.quantity});
   }
  }
 }
 if(changes.length)throw new MarketplaceStockConflict(changes);
 return {holds:[...planned.values()],recipeOutputs:[...recipeOutputs].sort()};
}
