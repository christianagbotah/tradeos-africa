import {describe,it,expect} from "vitest";
import {UnitConverter} from "@tradeos/domain";
import {recipeRequirements,recipeCapacity,type RecipeBasis} from "../src/marketplace/recipe-capacity.js";

const base=():RecipeBasis=>({
 outputId:"waakye",outputUnit:"plate",outputQuantity:10,saleUnit:"plate",converter:new UnitConverter([]),
 components:[
  {itemId:"rice",stockUnit:"kg",quantityPerOutput:2,wastePercent:10,available:220000000n},
  {itemId:"beans",stockUnit:"kg",quantityPerOutput:1,wastePercent:0,available:100000000n},
 ],
});
describe("prepared food capacity",()=>{
 it("uses canonical POS batch yield and waste, bounded by the scarcest ingredient",()=>{
  expect(recipeRequirements(base(),5)).toEqual([{itemId:"rice",unit:"kg",quantity:110000000n},{itemId:"beans",unit:"kg",quantity:50000000n}]);
  expect(recipeCapacity(base())).toBe(10);
  expect(recipeCapacity(base(),new Map([["rice:kg",44000000n],["beans:kg",100000000n]]))).toBe(2);
  expect(recipeCapacity(base(),new Map([["rice:kg",0n]]))).toBe(0);
 });
 it("shares remaining ingredients between differently priced menus and packaged products",()=>{
  const first=base(),remaining=new Map([["rice:kg",220000000n],["beans:kg",100000000n]]);
  for(const n of recipeRequirements(first,6)!)remaining.set(n.itemId+":"+n.unit,remaining.get(n.itemId+":"+n.unit)!-n.quantity);
  expect(recipeCapacity(first,remaining)).toBe(4);
  const second={...first,outputId:"rice-only",components:[{...first.components[0]!,quantityPerOutput:3,wastePercent:0}]};
  expect(recipeCapacity(second,remaining)).toBe(2);
 });
 it("converts serving units and rounds up fractional physical stock conservatively",()=>{
  const b={...base(),saleUnit:"double",converter:new UnitConverter([{from:"double",to:"plate",factor:2}])};
  expect(recipeCapacity(b)).toBe(5);
  const fraction={...base(),outputQuantity:3,components:[{itemId:"rice",stockUnit:"kg",quantityPerOutput:1,wastePercent:0,available:100000000n}]};
  expect(recipeRequirements(fraction,1)?.[0]?.quantity).toBe(33333334n);
  expect(recipeCapacity(fraction,new Map([["rice:kg",33333333n]]))).toBe(0);
 });
 it("fails closed on missing units, duplicate or circular ingredients, no recipe and zero or invalid quantity",()=>{
  const b=base();
  for(const invalid of [{...b,saleUnit:"bowl"},{...b,components:[]},{...b,components:[b.components[0]!,b.components[0]!]},{...b,components:[{...b.components[0]!,itemId:b.outputId}]},{...b,components:[{...b.components[0]!,quantityPerOutput:0}]},{...b,components:[{...b.components[0]!,wastePercent:100}]}]){
   expect(recipeCapacity(invalid)).toBeNull();
  }
  expect(recipeRequirements(b,100)).toBeNull();expect(recipeRequirements(b,1.5)).toBeNull();
 });
});
