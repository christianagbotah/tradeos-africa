import {describe,it,expect} from "vitest";
import {desktopCartStockError,desktopItemStockError,desktopStockFactor} from "./desktop-stock-guard.js";
import type {DesktopCatalogItem} from "./desktop-api-client.js";
import type {DesktopSellableItem} from "./types.js";
const item={itemId:"pack",key:"pack:each",name:"Pack",sku:null,kind:"PRODUCT",unitCode:"each",unitLabel:"Each",displayPriceMinor:4500,trackStock:true,stockUnitCode:"each",stockPerSaleUnit:1,availableStock:3} satisfies DesktopSellableItem;
const line={itemId:item.itemId,saleUnitCode:"each",quantity:3,displayName:item.name};
describe("desktop stock quantity guard",()=>{
 it("rejects absent or excessive stock and combines selling units",()=>{
  expect(desktopCartStockError([line],[item])).toBeNull();
  expect(desktopCartStockError([{...line,quantity:4}],[item])).toMatch(/only 3/);
  expect(desktopItemStockError({...item,availableStock:null})).toMatch(/cannot be verified/);
  expect(desktopItemStockError({...item,availableStock:0})).toMatch(/only 0/);
  expect(desktopCartStockError([{...line,quantity:1},{...line,saleUnitCode:"box",quantity:1}],[item,{...item,key:"pack:box",unitCode:"box",stockPerSaleUnit:3}])).toMatch(/only 3/);
  expect(desktopItemStockError({...item,trackStock:false,stockUnitCode:null,availableStock:null})).toBeNull();
 });
 it("resolves chained and reverse conversions, refuses inconsistent graph",()=>{
  const catalog={stockUnitCode:"each",conversions:[{fromUnitCode:"case",toUnitCode:"box",factor:2},{fromUnitCode:"box",toUnitCode:"each",factor:3}]} as DesktopCatalogItem;
  expect(desktopStockFactor(catalog,"case")).toBe(6);
  expect(desktopStockFactor({...catalog,stockUnitCode:"case"},"each")).toBeCloseTo(1/6);
  expect(desktopStockFactor({...catalog,conversions:[...catalog.conversions,{fromUnitCode:"case",toUnitCode:"each",factor:7}]},"case")).toBeNull();
 });
});
