import {describe,expect,it} from "vitest";
import {desktopCartPreview,verifiedDesktopQuote} from "./desktop-price-review.js";
import type {DesktopCartLine} from "./types.js";
const line:DesktopCartLine={key:"food:plate",itemId:"food",saleUnitCode:"plate",quantity:1.5,displayName:"Waakye",displaySku:null,displayUnitLabel:"Plate",displayPriceMinor:1000};
const quote={branchId:"branch",customerId:"customer",lines:[{itemId:"food",unitCode:"plate",quantity:1.5,unitPriceMinor:801,lineTotalMinor:1202}],totalMinor:1202};
describe("Desktop reviewed price snapshot",()=>{
 it("matches customer, branch, item, unit, quantity and exact total without changing the original cart",()=>{
  expect(verifiedDesktopQuote(quote,[line],"branch","customer")).toEqual({cart:[{...line,displayPriceMinor:801}],totalMinor:1202});
  expect(line.displayPriceMinor).toBe(1000);
  expect(verifiedDesktopQuote(quote,[line],"other","customer")).toBeNull();
  expect(verifiedDesktopQuote(quote,[line],"branch",null)).toBeNull();
  expect(verifiedDesktopQuote({...quote,totalMinor:1201},[line],"branch","customer")).toBeNull();
  expect(verifiedDesktopQuote({...quote,lines:[{...quote.lines[0],unitCode:"box"}]},[line],"branch","customer")).toBeNull();
  expect(verifiedDesktopQuote({...quote,lines:[{...quote.lines[0],unitPriceMinor:0.5}]},[line],"branch","customer")).toBeNull();
 });
 it("does not show invalid cart arithmetic as a charge amount",()=>{
  expect(desktopCartPreview([line])).toBe(1500);
  expect(desktopCartPreview([{...line,displayPriceMinor:101,quantity:0.5},{...line,displayPriceMinor:101,quantity:0.5}])).toBe(102);
  expect(desktopCartPreview([{...line,displayPriceMinor:Number.MAX_SAFE_INTEGER,quantity:2}])).toBeNull();
 });
});
