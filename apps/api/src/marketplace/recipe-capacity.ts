import {ConsumptionError,planConsumption,UnitConverter,UnitConversionError} from "@tradeos/domain";
import {quantityUnits} from "../commerce/valuation.js";
export type RecipeComponent={itemId:string;stockUnit:string;quantityPerOutput:number;wastePercent:number;available:bigint};
export type RecipeBasis={outputId:string;outputUnit:string;outputQuantity:number;saleUnit:string;converter:UnitConverter;components:RecipeComponent[]};
export type Requirement={itemId:string;unit:string;quantity:bigint};
/** Exact POS recipe algorithm, with conservative rounding to the stock journal precision.
 * Reject duplicate, zero or nonfinite component quantities. No recursive recipes. */
export function recipeRequirements(basis:RecipeBasis,quantity:number):Requirement[]|null{
 if(!Number.isInteger(quantity)||quantity<1||quantity>99||!basis.components.length||basis.components.length>50||new Set(basis.components.map(c=>c.itemId)).size!==basis.components.length)return null;
 try{
  const output=basis.converter.convert(quantity,basis.saleUnit,basis.outputUnit);
  const plan=planConsumption({id:basis.outputId,outputId:basis.outputId,outputKind:"PREPARED_PRODUCT",outputUnitId:basis.outputUnit,outputQuantity:basis.outputQuantity,components:basis.components.map(c=>({componentProductId:c.itemId,stockUnitId:c.stockUnit,quantityPerOutput:c.quantityPerOutput,expectedWastePercent:c.wastePercent}))},output);
  const requirements=plan.map(p=>{
   // POS compares the unrounded required quantity against availability before
   // journaling to eight decimals. Never reserve less than that requirement.
   const rounded=quantityUnits(p.totalPlannedQuantity);
   // Match assertStockAvailable's absolute Number.EPSILON comparison: a
   // binary floating point artifact must not hide a whole otherwise sellable portion.
   const conservative=Number(rounded)/1e8+Number.EPSILON<p.totalPlannedQuantity?rounded+1n:rounded;
   return {itemId:p.componentProductId,unit:p.stockUnitId,quantity:conservative};
  });
  return requirements.every(r=>r.quantity>0n&&r.itemId!==basis.outputId)?requirements:null;
 }catch(e){if(e instanceof ConsumptionError||e instanceof UnitConversionError||e instanceof Error&&e.message==="Unsafe stock quantity")return null;throw e;}
}
export function recipeCapacity(basis:RecipeBasis,remaining?:ReadonlyMap<string,bigint>):number|null{
 if(!recipeRequirements(basis,1))return null;
 const available=new Map(basis.components.map(c=>[c.itemId+":"+c.stockUnit,c.available]));
 let lo=0,hi=99;
 while(lo<hi){
  const mid=Math.ceil((lo+hi)/2),needs=recipeRequirements(basis,mid);
  if(needs&&needs.every(n=>n.quantity<=(remaining?.get(n.itemId+":"+n.unit)??available.get(n.itemId+":"+n.unit)??0n)))lo=mid;else hi=mid-1;
 }
 return lo;
}
