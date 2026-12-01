import {describe,it,expect} from "vitest";
import {mapCatalogItem,mapInventoryItem,projectSellableItems,indexInventory} from "./catalog-read-model";
import {cartStockError,addStockLine,itemStockError} from "./pos-stock-guard";
const item=mapCatalogItem({id:"pack",name:"Take Away Pack",kind:"PRODUCT",active:true,trackStock:true,stockUnitCode:"each",units:[{code:"each",label:"Each",canSell:true,defaultSalePriceMinor:4500},{code:"box",label:"Box",canSell:true,defaultSalePriceMinor:12000}],conversions:[{fromUnitCode:"box",toUnitCode:"each",factor:3}]});
const stock=(available:number)=>indexInventory([mapInventoryItem({id:"pack",stockUnitCode:"each",available})]);
describe("strict web POS stock cap",()=>{
 it("blocks zero and unknown availability, permits exactly available quantity",()=>{
  const [each,box]=projectSellableItems([item],stock(3));
  expect(cartStockError([{sellable:each!,quantity:3}])).toBeNull();
  expect(cartStockError([{sellable:each!,quantity:4}])).toMatch(/only 3/);
  expect(cartStockError(addStockLine([{sellable:box!,quantity:1}],each!))).toMatch(/only 3/);
  expect(itemStockError(projectSellableItems([item],stock(0))[0]!)).toMatch(/only 0/);
  expect(itemStockError(projectSellableItems([item],new Map())[0]!)).toMatch(/cannot be verified/);
  expect(cartStockError([{sellable:each!,quantity:3}],projectSellableItems([item],stock(2)))).toMatch(/only 2/);
 });
 it("blocks a missing conversion but allows genuine nonstock services",()=>{
  const broken=projectSellableItems([{...item,conversions:[]}],stock(3))[1]!;
  expect(itemStockError(broken)).toMatch(/cannot be verified/);
  const service=projectSellableItems([{...item,kind:"SERVICE",trackStock:false,stockUnitCode:null}],new Map())[0]!;
  expect(itemStockError(service)).toBeNull();
 });
});
