import {describe,expect,it} from "vitest";
import {DesktopApiClient} from "./desktop-api-client.js";
import type {SessionStore,SessionTokens} from "./session-store.js";
const id="11111111-1111-4111-8111-111111111111";
const branch="22222222-2222-4222-8222-222222222222";
const sale="33333333-3333-4333-8333-333333333333";
const tokens:SessionTokens={accessToken:"access",refreshToken:"refresh",accessExpiresAt:"2099-01-01T00:00:00Z",refreshExpiresAt:"2099-01-02T00:00:00Z"};
const pdf="%PDF-1.4\n"+"x".repeat(120);
function fixture(fetchImpl:typeof fetch,baseUrl="https://example.test"){
 let saved:SessionTokens|null=null;
 const store:SessionStore={async getTokens(){return saved;},async setTokens(tokens){saved=tokens;},async clearTokens(){saved=null;}};
 return {store,client:new DesktopApiClient({baseUrl,sessionStore:store,platform:"WINDOWS",appVersion:"test",fetchImpl})};
}
describe("Desktop receipt PDF delivery",()=>{
 it("downloads the actual scoped server PDF and never uses a local receipt number",async()=>{
  const {store,client}=fixture(async(input,init)=>{
   expect(String(input)).toContain("/v1/sales/"+sale+"/receipt.pdf?");
   const url=new URL(String(input));expect(url.searchParams.get("businessId")).toBe(id);expect(url.searchParams.get("branchId")).toBe(branch);expect(url.searchParams.get("paper")).toBe("58mm");
   expect(new Headers(init?.headers).get("authorization")).toBe("Bearer access");
   return new Response(pdf,{headers:{"content-type":"application/pdf"}});
  });
  await store.setTokens(tokens);
  expect(new TextDecoder().decode(await client.downloadReceiptPdf(id,branch,sale,"58mm"))).toBe(pdf);
 });
 it("rejects non-PDF, oversized, unauthorized and changed-session responses",async()=>{
  for(const response of [()=>new Response("html",{headers:{"content-type":"text/html"}}),()=>new Response(pdf,{headers:{"content-type":"application/pdf","content-length":"6000001"}}),()=>new Response("bad",{status:401}),()=>new Response("x".repeat(110),{headers:{"content-type":"application/pdf"}})]){
   const {store,client}=fixture(async()=>response());await store.setTokens(tokens);
   await expect(client.downloadReceiptPdf(id,branch,sale,"A5")).rejects.toThrow();
  }
  const f=fixture(async()=>{await f.store.setTokens({...tokens,accessToken:"other",refreshToken:"other"});return new Response(pdf,{headers:{"content-type":"application/pdf"}});});
  await f.store.setTokens(tokens);
  await expect(f.client.downloadReceiptPdf(id,branch,sale,"80mm")).rejects.toThrow();
 });
});
