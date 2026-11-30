import {describe,expect,it} from "vitest";
import {formatMoney} from "./format";

describe("Native currency presentation",()=>{
 it("uses canonical currency exponents with compact cedi style",()=>{
  expect(formatMoney(123456,"GHS")).toBe("₵1,234.56");
  expect(formatMoney(-123456,"ghs")).toBe("-₵1,234.56");
  expect(formatMoney(1234,"UGX")).toBe("USh 1,234");
  expect(formatMoney(1234,"TND")).toBe("DT 1.234");
  expect(formatMoney(Number.MAX_SAFE_INTEGER,"GHS")).toBe("₵90,071,992,547,409.91");
 });
 it("does not display invalid or unknown money as verified",()=>{
  for(const n of [NaN,Infinity,1.2,Number.MAX_SAFE_INTEGER+1])expect(formatMoney(n,"GHS")).toBe("—");
  expect(formatMoney(100,"XXX")).toBe("—");
 });
});
