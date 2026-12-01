import {afterAll,beforeAll,beforeEach,describe,expect,it} from "vitest";
import {buildApp} from "../src/app.js";
import {createPool} from "../src/db.js";
process.env.DATABASE_URL??="postgresql://tradeos:tradeos@127.0.0.1:5432/tradeos_ci";
const pool=createPool(),app=buildApp(pool);
beforeAll(async()=>{await app.ready();});beforeEach(async()=>{await pool.query("TRUNCATE TABLE app_users,businesses CASCADE");});afterAll(async()=>{await app.close();await pool.end();});
async function merchant(tag:string){
 const r=await app.inject({method:"POST",url:"/v1/auth/register",payload:{displayName:"Synthetic Owner",email:"sync-review-"+tag+"@tradeos.test",password:"TradeOS-Test-1234",platform:"WEB",deviceKey:tag,appVersion:"test"}});
 expect(r.statusCode).toBe(201);const headers={authorization:"Bearer "+r.json().session.accessToken};
 const b=await app.inject({method:"POST",url:"/v1/onboarding/business",headers,payload:{name:"Receipt review "+tag,businessType:"RETAIL_HARDWARE",branchName:"Main"}});
 expect(b.statusCode).toBe(201);return {headers,businessId:b.json().business.id as string,branchId:b.json().branch.id as string};
}
describe("Historical receipt review",()=>{
 it("exposes only scoped metadata with bounded results and never replays or changes a receipt",async()=>{
  const a=await merchant("a"),b=await merchant("b");
  const seed=async(m:typeof a,count:number)=>pool.query(`INSERT INTO sync_mutations(business_id,branch_id,client_id,client_mutation_id,mutation_type,request_payload,status,received_at)
   SELECT $1,$2,'private-device','private-client-'||n,CASE WHEN n=1 THEN 'SALE_CREATE' ELSE 'private-unknown' END,'{"secret":"DO_NOT_EXPOSE"}'::jsonb,'RECEIVED',now()-n*interval '1 second' FROM generate_series(1,$3::int) n`,[m.businessId,m.branchId,count]);
  await seed(a,51);await seed(b,1);
  const path=(m:typeof a)=>"/v1/sync/review?businessId="+m.businessId+"&branchId="+m.branchId;
  const before=(await pool.query("SELECT to_jsonb(s) AS value FROM sync_mutations s ORDER BY id")).rows;
  const result=await app.inject({method:"GET",url:path(a),headers:a.headers});
  expect(result.statusCode,result.body).toBe(200);expect(result.headers["cache-control"]).toContain("no-store");
  expect(result.json()).toMatchObject({businessId:a.businessId,branchId:a.branchId,pendingCount:51,truncated:true,canReplay:false});
  expect(result.json().items).toHaveLength(50);expect(result.json().items.every((r:{disposition:string;mutationType:string})=>r.disposition==="REVIEW_REQUIRED"&&r.mutationType==="OTHER")).toBe(true);
  for(const secret of ["DO_NOT_EXPOSE","private-device","private-client","private-unknown"])expect(result.body).not.toContain(secret);
  expect((await app.inject({method:"GET",url:path(b),headers:b.headers})).json().pendingCount).toBe(1);
  expect((await app.inject({method:"GET",url:path(a),headers:b.headers})).statusCode).toBe(403);
  expect((await app.inject({method:"GET",url:path(a).replace(a.branchId,b.branchId),headers:a.headers})).statusCode).toBe(404);
  expect((await app.inject({method:"GET",url:path(a)})).statusCode).toBe(401);
  await pool.query("UPDATE business_memberships SET role='CASHIER' WHERE business_id=$1",[a.businessId]);
  expect((await app.inject({method:"GET",url:path(a),headers:a.headers})).statusCode).toBe(403);
  expect((await pool.query("SELECT to_jsonb(s) AS value FROM sync_mutations s ORDER BY id")).rows).toEqual(before);
  expect((await pool.query("SELECT count(*)::int AS n FROM sales")).rows[0].n).toBe(0);
 });
});

describe("Authenticated device receipt evidence",()=>{
 it("matches only the authenticated installation, exact branch and original references without posting or exposing payload",async()=>{
  const a=await merchant("device-a"),b=await merchant("device-b");
  await pool.query(`INSERT INTO sync_mutations(business_id,branch_id,client_id,client_mutation_id,mutation_type,request_payload,result_payload,status)
    VALUES ($1,$2,'device-a','known-applied','SALE_CREATE','{"private":"HIDDEN_REQUEST"}','{"private":"HIDDEN_RESULT"}','APPLIED'),
           ($1,$2,'device-a','known-received','CUSTOMER_PAYMENT_CREATE','{}',null,'RECEIVED'),
           ($1,$2,'device-a','known-rejected','SALE_CREATE','{}','{"private":"HIDDEN_REJECTION"}','REJECTED'),
           ($1,$2,'another-installation','foreign-device','SALE_CREATE','{}',null,'APPLIED'),
           ($3,$4,'device-a','foreign-tenant','SALE_CREATE','{}',null,'APPLIED')`,[a.businessId,a.branchId,b.businessId,b.branchId]);
  const before=(await pool.query("SELECT to_jsonb(s) AS value FROM sync_mutations s ORDER BY id")).rows;
  const payload={businessId:a.businessId,branchId:a.branchId,clientMutationIds:["known-applied","known-received","known-rejected","foreign-device","foreign-tenant","missing"]};
  const call=(body:unknown,headers?:typeof a.headers)=>app.inject({method:"POST",url:"/v1/sync/device-receipt-evidence",...(headers?{headers}:{}),payload:body as object});
  const reply=await call(payload,a.headers);expect(reply.statusCode,reply.body).toBe(200);
  expect(reply.headers["cache-control"]).toContain("no-store");
  const body=reply.json();expect(body).toMatchObject({businessId:a.businessId,branchId:a.branchId,canReplay:false,canDiscard:false});
  expect(body.items.map((x:{receiptStatus:string})=>x.receiptStatus)).toEqual(["APPLIED","RECEIVED","REJECTED","NOT_FOUND_ON_DEVICE","NOT_FOUND_ON_DEVICE","NOT_FOUND_ON_DEVICE"]);
  expect(body.items[3]).toEqual({clientMutationId:"foreign-device",receiptStatus:"NOT_FOUND_ON_DEVICE",mutationType:null,receivedAt:null});
  for(const secret of ["HIDDEN_REQUEST","HIDDEN_RESULT","HIDDEN_REJECTION","another-installation"])expect(reply.body).not.toContain(secret);
  expect((await call(payload)).statusCode).toBe(401);
  expect((await call(payload,b.headers)).statusCode).toBe(403);
  expect((await call({...payload,branchId:b.branchId},a.headers)).statusCode).toBe(404);
  expect((await call({...payload,clientId:"another-installation"},a.headers)).statusCode).toBe(400);
  expect((await call({...payload,clientMutationIds:["same","same"]},a.headers)).statusCode).toBe(400);
  expect((await call({...payload,clientMutationIds:Array.from({length:21},(_,i)=>"id-"+i)},a.headers)).statusCode).toBe(400);
  await pool.query("UPDATE business_memberships SET role='CASHIER' WHERE business_id=$1",[a.businessId]);
  expect((await call(payload,a.headers)).statusCode).toBe(403);
  expect((await pool.query("SELECT to_jsonb(s) AS value FROM sync_mutations s ORDER BY id")).rows).toEqual(before);
  expect((await pool.query("SELECT count(*)::int AS n FROM sales")).rows[0].n).toBe(0);
 });
});
