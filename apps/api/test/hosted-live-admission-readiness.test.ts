import {describe,it,expect,vi,beforeEach,afterEach} from "vitest";
import type {DatabasePool} from "../src/db.js";
import {selectedGateway} from "../src/payment-providers/service.js";
import {isGatewayVaultConfigured} from "../src/payment-providers/vault.js";
import {hostedLiveReleaseEnabled,getHostedLiveAdmission,requireHostedLiveAdmission} from "../src/payment-providers/live-readiness.js";
vi.mock("../src/payment-providers/service.js",()=>({selectedGateway:vi.fn()}));
vi.mock("../src/payment-providers/vault.js",()=>({isGatewayVaultConfigured:vi.fn()}));
const business="11111111-1111-4111-8111-111111111111",branch="22222222-2222-4222-8222-222222222222";
const row={id:"33333333-3333-4333-8333-333333333333",clearing_account_id:"44444444-4444-4444-8444-444444444444",credential_revision:2};
const fixture=(rows:unknown[]=[row])=>{const query=vi.fn(async(_sql:string,_params?:unknown[])=>({rows,rowCount:rows.length}));return {query,db:{query} as unknown as DatabasePool};};
beforeEach(()=>{vi.resetAllMocks();vi.stubEnv("TRADEOS_PAYSTACK_POS_ENABLED","true");vi.stubEnv("TRADEOS_FLUTTERWAVE_POS_ENABLED","");vi.mocked(selectedGateway).mockResolvedValue("PAYSTACK");vi.mocked(isGatewayVaultConfigured).mockReturnValue(true);});
afterEach(()=>vi.unstubAllEnvs());
describe("read-only hosted admission guards",()=>{
 it("never treats an unsupported provider as an enabled gateway",()=>{
  vi.stubEnv("TRADEOS_FLUTTERWAVE_POS_ENABLED","true");
  expect(hostedLiveReleaseEnabled("FLUTTERWAVE")).toBe(true);
  for(const v of [null,undefined,"HUBTEL","paystack",42,{}])expect(hostedLiveReleaseEnabled(v)).toBe(false);
 });
 it("does not query when scope, vault, preference, or release flag is not eligible",async()=>{
  const f=fixture();
  expect(await getHostedLiveAdmission(f.db,"bad",branch,"PAYSTACK","MOMO")).toBeNull();
  expect(await getHostedLiveAdmission(f.db,business,branch,"FLUTTERWAVE","MOMO")).toBeNull();
  vi.mocked(isGatewayVaultConfigured).mockReturnValue(false);
  expect(await getHostedLiveAdmission(f.db,business,branch,"PAYSTACK","CARD")).toBeNull();
  vi.mocked(isGatewayVaultConfigured).mockReturnValue(true);
  vi.mocked(selectedGateway).mockResolvedValue("FLUTTERWAVE");
  expect(await getHostedLiveAdmission(f.db,business,branch,"PAYSTACK","CARD")).toBeNull();
  expect(f.query).not.toHaveBeenCalled();
 });
 it("requires separate active reviewers, current credentials and exact clearing scope",async()=>{
  const f=fixture();
  expect(await getHostedLiveAdmission(f.db,business,branch,"PAYSTACK","MOMO")).toEqual({id:row.id,provider:"PAYSTACK",credentialRevision:2,clearingAccountId:row.clearing_account_id,method:"MOMO"});
  expect(f.query).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("reviewer.id<>approver.id"),[business,branch,"PAYSTACK","MOMO"]);
  const sql=String(f.query.mock.calls[0]?.[0]);
  for(const guard of ["c.revision=a.credential_revision","c.environment='LIVE'","reviewer.is_active AND approver.is_active","m.provider=a.provider_code","m.currency_code='GHS'","NOT EXISTS(SELECT 1 FROM hosted_gateway_live_revocations"])expect(sql).toContain(guard);
  expect(sql).toMatch(/^SELECT /);
 });
 it("rejects absent, ambiguous and corrupt admission records",async()=>{
  for(const rows of [[],[row,row],[{...row,id:null}],[{...row,clearing_account_id:123}],[{...row,credential_revision:0}],[{...row,credential_revision:"2"}]]){
   const f=fixture(rows);
   await expect(requireHostedLiveAdmission(f.db,business,branch,"PAYSTACK","CARD")).rejects.toMatchObject({code:"HOSTED_LIVE_NOT_ADMITTED"});
  }
 });
});
