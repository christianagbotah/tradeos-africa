import {afterEach,describe,expect,it,vi} from "vitest";
import type {DatabasePool} from "../src/db.js";
import {getHostedLiveAdmission,requireHostedLiveAdmission} from "../src/payment-providers/live-readiness.js";
const business="11111111-1111-4111-8111-111111111111",branch="22222222-2222-4222-8222-222222222222",id="33333333-3333-4333-8333-333333333333",account="44444444-4444-4444-8444-444444444444";
afterEach(()=>vi.unstubAllEnvs());
describe("hosted production release readiness",()=>{
 it("does not query or admit an unenabled provider",async()=>{
  vi.stubEnv("TRADEOS_PAYSTACK_POS_ENABLED","");
  const query=vi.fn();const db={query} as unknown as DatabasePool;
  expect(await getHostedLiveAdmission(db,business,branch,"PAYSTACK","MOMO")).toBeNull();
  await expect(requireHostedLiveAdmission(db,business,branch,"PAYSTACK","MOMO")).rejects.toMatchObject({code:"HOSTED_LIVE_NOT_ADMITTED"});
  expect(query).not.toHaveBeenCalled();
 });
 it("matches the selected gateway, live approval, current revision, branch and clearing account",async()=>{
  vi.stubEnv("TRADEOS_PAYSTACK_POS_ENABLED","true");
  vi.stubEnv("TRADEOS_GATEWAY_CREDENTIAL_MASTER_KEY_BASE64",Buffer.alloc(32,1).toString("base64"));
  const query=vi.fn(async(sql:string,params:unknown[])=>{
   if(sql.includes("business_payment_gateway_preferences"))return {rows:[{provider_code:"PAYSTACK"}]};
   expect(params).toEqual([business,branch,"PAYSTACK","MOMO"]);
   expect(sql).toContain("c.revision=a.credential_revision");expect(sql).toContain("m.provider=a.provider_code");
   expect(sql).toContain("hosted_gateway_live_revocations");
   return {rows:[{id,credential_revision:4,clearing_account_id:account}]};
  });
  const db={query} as unknown as DatabasePool;
  expect(await getHostedLiveAdmission(db,business,branch,"PAYSTACK","MOMO")).toEqual({id,provider:"PAYSTACK",credentialRevision:4,clearingAccountId:account,method:"MOMO"});
  query.mockImplementationOnce(async()=>({rows:[{provider_code:"HUBTEL"}]}));
  expect(await getHostedLiveAdmission(db,business,branch,"PAYSTACK","MOMO")).toBeNull();
  query.mockImplementationOnce(async()=>({rows:[{provider_code:"PAYSTACK"}]})).mockImplementationOnce(async()=>({rows:[]}));
  expect(await getHostedLiveAdmission(db,business,branch,"PAYSTACK","MOMO")).toBeNull();
 });
});
