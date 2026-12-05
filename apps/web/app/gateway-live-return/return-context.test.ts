import {describe,expect,it} from "vitest";
import {readHostedReturn} from "./return-context";
import {readFileSync} from "node:fs";
const sale="11111111-1111-4111-8111-111111111111";
describe("hosted provider return navigation",()=>{
 it("extracts only the original sale hint and discards all untrusted provider evidence",()=>{
  expect(readHostedReturn("?sale="+sale+"&status=successful&amount=1&transaction_id=12345&reference=other&redirect=https://evil.test")).toEqual({saleId:sale});
 });
 it("rejects duplicate, malformed and oversized sale contexts",()=>{
  for(const query of ["","?sale=bad","?sale="+sale+"&sale="+sale,"?sale="+sale+"&x="+"a".repeat(2048)])expect(readHostedReturn(query)).toBeNull();
 });
 it("does not invoke a payment mutation or assert successful payment on redirect",()=>{
  const source=readFileSync(new URL("./return-panel.tsx",import.meta.url),"utf8");
  expect(source).toContain("window.history.replaceState");
  expect(source).toContain("Payment status not confirmed");
  expect(source).not.toMatch(/fetch\s*\(|axios|verifyHostedLiveCheckout|initializeHostedLiveCheckout|payment successful/i);
  expect(source).toContain('href="/sales"');
 });
});
