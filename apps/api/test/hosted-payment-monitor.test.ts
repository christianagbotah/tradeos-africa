import {describe,it,expect,vi,afterEach} from "vitest";
import type {DatabasePool} from "../src/db.js";
import {projectHostedEvidence,getHostedPaymentEvidence} from "../src/payment-providers/live-monitor.js";
const row={id:"11111111-1111-4111-8111-111111111111",sale_id:"22222222-2222-4222-8222-222222222222",provider_code:"PAYSTACK",state:"READY",currency_code:"GHS",expected_amount_minor:"4500",payment_method:"MOMO",created_at:new Date("2026-12-01T00:00:00Z"),updated_at:new Date("2026-12-01T00:00:00Z"),sale_status:"OPEN",payment_status:"PENDING",ledger_matches:false,receipt_count:0,payment_count:1,canonical_matches:true};
describe("hosted evidence projection",()=>{
 it("does not equate ready checkout with receipt or bank settlement",()=>{
  expect(projectHostedEvidence({...row,checkout_url:"https://checkout.paystack.com/example",secret:"hidden"} as typeof row)).toEqual({attemptId:row.id,saleId:row.sale_id,provider:"PAYSTACK",state:"READY",currencyCode:"GHS",expectedAmountMinor:"4500",paymentMethod:"MOMO",recordedPayment:"UNPAID_OR_UNCONFIRMED",bankSettlementVerified:false,createdAt:row.created_at.toISOString(),updatedAt:row.updated_at.toISOString()});
 });
 it("requires canonical receipt evidence before displaying verified payment",()=>{
  const paid={...row,state:"RECONCILED",sale_status:"COMPLETED",payment_status:"SUCCEEDED",ledger_matches:true,receipt_count:1};
  expect(projectHostedEvidence(paid).recordedPayment).toBe("VERIFIED_RECEIPT");
  expect(projectHostedEvidence({...paid,receipt_count:2}).recordedPayment).toBe("REVIEW_REQUIRED");
  expect(projectHostedEvidence({...paid,payment_count:2}).recordedPayment).toBe("REVIEW_REQUIRED");
  expect(projectHostedEvidence({...row,receipt_count:1}).recordedPayment).toBe("REVIEW_REQUIRED");
  expect(projectHostedEvidence({...paid,ledger_matches:false}).recordedPayment).toBe("REVIEW_REQUIRED");
  expect(projectHostedEvidence({...paid,canonical_matches:false}).recordedPayment).toBe("REVIEW_REQUIRED");
  expect(projectHostedEvidence({...row,ledger_matches:true}).recordedPayment).toBe("REVIEW_REQUIRED");
 });
 it("refuses corrupt identities or unsafe amounts",()=>{
  for(const bad of [{id:"bad"},{expected_amount_minor:"9007199254740993"},{provider_code:"HUBTEL"},{currency_code:"USD"}])expect(()=>projectHostedEvidence({...row,...bad})).toThrow();
 });
});

const scope={businessId:"11111111-1111-4111-8111-111111111111",branchId:"22222222-2222-4222-8222-222222222222",userId:"33333333-3333-4333-8333-333333333333",membershipId:"44444444-4444-4444-8444-444444444444",role:"ACCOUNTANT"};
function monitorFixture(allowed:boolean){
 const calls:Array<{sql:string;params:unknown[]|undefined}>=[];
 const release=vi.fn();
 const query=vi.fn(async(sql:string,params?:unknown[])=>{
  calls.push({sql,params});
  if(sql==="BEGIN"||sql==="COMMIT"||sql==="ROLLBACK"||sql==="SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")return {rows:[],rowCount:0};
  if(sql.includes("FROM business_memberships m"))return {rows:allowed?[{ok:1}]:[],rowCount:allowed?1:0};
  if(sql.includes("FROM business_payment_gateway_preferences"))return {rows:[{provider_code:"PAYSTACK"}],rowCount:1};
  if(sql.includes("FROM hosted_gateway_live_attempts a"))return {rows:[row,{...row,id:scope.userId,sale_id:scope.membershipId}],rowCount:2};
  throw Error("Unexpected SQL in read-only monitor");
 });
 const connect=vi.fn(async()=>({query,release}));
 return {pool:{connect} as unknown as DatabasePool,connect,release,calls,query};
}
afterEach(()=>vi.unstubAllEnvs());
describe("hosted evidence query boundaries",()=>{
 it("rejects unsupported roles and invalid limits before connecting",async()=>{
  const f=monitorFixture(false);
  for(const invalid of [{...scope,role:"CASHIER"},{...scope,businessId:"bad"}])
    await expect(getHostedPaymentEvidence(f.pool,invalid,50)).rejects.toMatchObject({code:"HOSTED_EVIDENCE_SCOPE_INVALID"});
  for(const limit of [0,101,1.5,NaN])await expect(getHostedPaymentEvidence(f.pool,scope,limit)).rejects.toMatchObject({code:"HOSTED_EVIDENCE_SCOPE_INVALID"});
  expect(f.connect).not.toHaveBeenCalled();
 });
 it("rejects missing current membership or branch and never reads payment evidence",async()=>{
  const f=monitorFixture(false);
  await expect(getHostedPaymentEvidence(f.pool,scope,50)).rejects.toMatchObject({code:"HOSTED_EVIDENCE_SCOPE_DENIED"});
  expect(f.calls.map(c=>c.sql)).toEqual(["BEGIN","SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",expect.stringContaining("br.business_id=b.id"),"ROLLBACK"]);
  expect(f.calls[2]?.params).toEqual([scope.membershipId,scope.userId,scope.businessId,scope.branchId,scope.role]);
  expect(f.release).toHaveBeenCalledOnce();
 });
 it("reads only scoped bounded evidence and never asserts live collection or bank settlement",async()=>{
  vi.stubEnv("TRADEOS_PAYSTACK_POS_ENABLED","");
  const f=monitorFixture(true);
  const data=await getHostedPaymentEvidence(f.pool,scope,1);
  expect(data).toMatchObject({businessId:scope.businessId,branchId:scope.branchId,preferredProvider:"PAYSTACK",collectionEnabled:false,releaseStatus:"ROUTES_NOT_RELEASED",admittedMethods:[],hasMore:true,attempts:[{attemptId:row.id,recordedPayment:"UNPAID_OR_UNCONFIRMED",bankSettlementVerified:false}]});
  expect(f.calls[1]?.sql).toBe("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
  const evidence=f.calls.find(x=>x.sql.includes("FROM hosted_gateway_live_attempts a"))!;
  expect(evidence.params).toEqual([scope.businessId,scope.branchId,2]);
  expect(evidence.sql).toContain("WHERE a.business_id=$1 AND a.branch_id=$2");
  expect(evidence.sql).not.toMatch(/encrypted_credentials|checkout_url|secret_key/i);
  expect(f.calls.every(x=>!/^\s*(INSERT|UPDATE|DELETE|ALTER|DROP)\b/i.test(x.sql))).toBe(true);
  expect(f.calls.at(-1)?.sql).toBe("COMMIT");
  expect(f.release).toHaveBeenCalledOnce();
 });
});
