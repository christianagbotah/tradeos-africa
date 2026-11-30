import {describe,expect,it} from "vitest";
import {cartLinePreviewMinor,cartSubtotalPreviewMinor} from "./cart-preview";
const line=(priceMinor:number,quantity:number)=>({sellable:{priceMinor},quantity});
describe("POS display estimate in whole minor units",()=>{
 it("rounds each line rather than the grand total",()=>{
  expect(cartLinePreviewMinor(101,0.5)).toBe(51);
  expect(cartSubtotalPreviewMinor([line(101,0.5),line(101,0.5)])).toBe(102);
  expect(cartSubtotalPreviewMinor([line(1000,1),line(200,1),line(2000,1),line(800,1)])).toBe(4000);
  expect(cartSubtotalPreviewMinor([])).toBe(0);
 });
 it("never treats an invalid or overflowing subtotal as zero",()=>{
  for(const input of [line(NaN,1),line(5,Infinity),line(5,0),line(5,-1),line(-1,1),line(0.5,1),line(Number.MAX_SAFE_INTEGER,2)])expect(cartSubtotalPreviewMinor([input])).toBeNull();
  expect(cartSubtotalPreviewMinor([line(Number.MAX_SAFE_INTEGER,1),line(1,1)])).toBeNull();
 });
});
