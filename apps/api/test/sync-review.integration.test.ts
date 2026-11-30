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
