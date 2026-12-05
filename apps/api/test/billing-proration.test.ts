import {describe,expect,it} from "vitest";
import {calculateProration} from "../src/platform-admin/billing-proration.js";
describe("Exact subtotal proration preview",()=>{
 it("rounds each remaining-period line half up, including zero and three decimal currencies",()=>{
  expect(calculateProration(10000,15000,"100","50")).toEqual({creditMinor:5000,chargeMinor:7500,deltaMinor:2500});
  expect(calculateProration(3,1,"2","1")).toEqual({creditMinor:2,chargeMinor:1,deltaMinor:-1});
  expect(calculateProration(1234,2345,"100","0")).toEqual({creditMinor:0,chargeMinor:0,deltaMinor:0});
  expect(calculateProration(Number.MAX_SAFE_INTEGER,0,"100","100")).toEqual({creditMinor:Number.MAX_SAFE_INTEGER,chargeMinor:0,deltaMinor:-Number.MAX_SAFE_INTEGER});
  expect(()=>calculateProration(1,2,"100","101")).toThrow();
  expect(()=>calculateProration(1,2,"0","0")).toThrow();
  expect(()=>calculateProration(1.1,2,"10","5")).toThrow();
 });
});
