import {describe,expect,it} from "vitest";
import {readFileSync} from "node:fs";
const runtime=readFileSync(new URL("./desktop-runtime.ts",import.meta.url),"utf8");
const pos=readFileSync(new URL("../screens/Pos.tsx",import.meta.url),"utf8");
const dialog=readFileSync(new URL("../components/CheckoutDialog.tsx",import.meta.url),"utf8");
describe("Desktop sale acknowledgement boundary",()=>{
 it("requires verified completed sale evidence rather than disappearance from the local queue",()=>{
  expect(runtime).toContain("this.queue.getCompletedSale(clientMutationId,ready.membership.businessId,ready.branch.id)");
  expect(runtime).toContain('errorCode:"COMPLETION_UNVERIFIED"');
  expect(runtime).toContain("finally{this.saleBusy=false;}");
  expect(pos).not.toContain("result.clientMutationId.slice");
  expect(pos).toContain("captureLock.current||captureOutcome!==null||!checkoutOpen");
  expect(dialog).toContain("captureOutcome.totalMinor");
  expect(dialog).toContain('if(captureOutcome?.kind!=="DEMO")return');
 });
 it("keeps pending and ambiguous outcomes distinct and does not reopen tender on sync check",()=>{
  const check=pos.slice(pos.indexOf("async function handleRetry"),pos.indexOf("function handleCheckoutClose"));
  expect(check).not.toContain("setCaptureOutcome(null)");
  expect(dialog).toContain("Official receipt unavailable until completion is verified.");
  expect(dialog).toContain("parseMoneyInput(tendered,currencyCode)");
 });
});
