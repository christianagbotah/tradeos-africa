import {describe,expect,it} from "vitest";
import {formatAdminMoney,planPriceInput,parsePlanPrice} from "./admin-money";
describe("System administrator currency precision",()=>{
 it("renders Ghana cedi and correct zero/three decimal currencies without floating point conversion",()=>{
  expect(formatAdminMoney(123456,"GHS")).toBe("₵ 1,234.56");
  expect(formatAdminMoney(1234,"UGX")).toBe("USh 1,234");
  expect(formatAdminMoney(1234,"TND")).toBe("DT 1.234");
  expect(formatAdminMoney(Number.MAX_SAFE_INTEGER,"GHS")).toBe("₵ 90,071,992,547,409.91");
  expect(formatAdminMoney(null,"GHS")).toBe("Not available");
  expect(formatAdminMoney(1234,"XXX")).toBe("Not available");
 });
 it("round trips plans without silently converting currency or rounding a price",()=>{
  for(const [amount,currency] of [[12345,"GHS"],[12345,"UGX"],[12345,"TND"],[Number.MAX_SAFE_INTEGER,"GHS"]] as const){
   expect(parsePlanPrice(planPriceInput(amount,currency),currency)).toBe(amount);
  }
  expect(parsePlanPrice("1.01","UGX")).toBeNull();
  expect(parsePlanPrice("1.2345","TND")).toBeNull();
  expect(parsePlanPrice("1,2","GHS")).toBeNull();
  expect(parsePlanPrice("-5","GHS")).toBeNull();
  expect(parsePlanPrice("123","XXX")).toBeNull();
 });
});
