import {describe,it,expect} from "vitest";
import {DesktopApiClient,SessionExpiredError} from "./desktop-api-client.js";
import type {SessionStore,SessionTokens} from "./session-store.js";
const old:SessionTokens={accessToken:"old",refreshToken:"old-refresh",accessExpiresAt:"2099-01-01T00:00:00Z",refreshExpiresAt:"2099-01-02T00:00:00Z"},next={...old,accessToken:"new",refreshToken:"new-refresh"};
describe("Desktop API session fence",()=>{
 it("does not retry unauthorized data with a different account or clear its credentials",async()=>{
  let tokens:SessionTokens|null=old,calls=0;
  const store:SessionStore={async getTokens(){return tokens;},async setTokens(v){tokens=v;},async clearTokens(){tokens=null;}};
  const client=new DesktopApiClient({baseUrl:"https://example.test",sessionStore:store,platform:"WINDOWS",appVersion:"test",fetchImpl:async(_url,init)=>{calls++;expect(new Headers(init?.headers).get("authorization")).toBe("Bearer old");tokens=next;return new Response('{"error":"AUTH_REQUIRED"}',{status:401});}});
  await expect(client.getMe()).rejects.toBeInstanceOf(SessionExpiredError);
  expect(calls).toBe(1);expect(tokens).toEqual(next);
 });
});
