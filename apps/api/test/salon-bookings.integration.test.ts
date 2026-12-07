import {afterAll,beforeAll,describe,expect,it} from "vitest";
import {randomUUID} from "node:crypto";
import {buildApp} from "../src/app.js";
import {createPool} from "../src/db.js";
const dbUrl=process.env.DATABASE_URL??"postgresql://tradeos:tradeos@127.0.0.1:5432/tradeos_ci";
const parsed=new URL(dbUrl);
if(!["localhost","127.0.0.1"].includes(parsed.hostname)||parsed.pathname!=="/tradeos_ci")throw new Error("Salon acceptance requires disposable CI database");
process.env.DATABASE_URL=dbUrl;
const pool=createPool(),app=buildApp(pool);
beforeAll(async()=>{await app.ready();});
afterAll(async()=>{await app.close();await pool.end();});
async function salon(){
 const id=randomUUID();
 const r=await app.inject({method:"POST",url:"/v1/auth/register",payload:{displayName:"Synthetic salon owner",email:id+"@tradeos.test",password:"TradeOS-Test-1234",platform:"WEB",deviceKey:id,appVersion:"test"}});
 expect(r.statusCode,r.body).toBe(201);
 const headers={authorization:"Bearer "+r.json().session.accessToken};
 const o=await app.inject({method:"POST",url:"/v1/onboarding/business",headers,payload:{name:"Synthetic salon",businessType:"SALON_BARBER",branchName:"Main",currencyCode:"GHS"}});
 expect(o.statusCode,o.body).toBe(201);
 const {business,branch}=o.json();
 const staff=(await pool.query<{id:string}>("SELECT id FROM staff WHERE business_id=$1 AND role='OWNER'",[business.id])).rows[0]!;
 return {headers,businessId:business.id as string,branchId:branch.id as string,staffId:staff.id};
}
describe("salon calendar persistence",()=>{
 it("prevents staff and chair collisions, isolates tenants and makes appointment changes replay safe",async()=>{
  const a=await salon(),b=await salon();
  const endpoint="/v1/salon/bookings",q="?businessId="+a.businessId+"&branchId="+a.branchId;
  const draft={bookingId:randomUUID(),staffId:a.staffId,chairCode:" chair-1 ",serviceLabel:"Haircut",startsAt:"2026-12-07T09:00:00.000Z",endsAt:"2026-12-07T09:30:00.000Z"};
  const post=(payload:object)=>app.inject({method:"POST",url:endpoint+q,headers:a.headers,payload});
  expect((await app.inject({method:"POST",url:endpoint+q,headers:b.headers,payload:draft})).statusCode).toBe(403);
  expect((await post({...draft,staffId:b.staffId})).statusCode).toBe(400);
  const creates=await Promise.all([post(draft),post(draft)]);
  expect(creates.map(r=>r.statusCode).sort()).toEqual([200,201]);
  expect((await post({...draft,serviceLabel:"Changed"})).statusCode).toBe(409);
  expect((await post({...draft,bookingId:randomUUID(),chairCode:"CHAIR-2"})).statusCode).toBe(409);
  const employee=(await pool.query<{id:string}>("INSERT INTO staff(business_id,display_name,role) VALUES($1,'Synthetic stylist','STAFF') RETURNING id",[a.businessId])).rows[0]!;
  expect((await post({...draft,bookingId:randomUUID(),staffId:employee.id})).statusCode).toBe(409);
  const adjacent={...draft,bookingId:randomUUID(),startsAt:draft.endsAt,endsAt:"2026-12-07T10:00:00.000Z"};
  expect((await post(adjacent)).statusCode).toBe(201);
  const patch=(payload:object,id=draft.bookingId)=>app.inject({method:"PATCH",url:endpoint+"/"+id+q,headers:a.headers,payload});
  const start={commandId:randomUUID(),expectedRevision:0,action:"START"};
  const starts=await Promise.all([patch(start),patch(start)]);
  expect(starts.map(r=>r.statusCode)).toEqual([200,200]);
  expect(starts.map(r=>r.json().replayed).sort()).toEqual([false,true]);
  expect((await patch({...start,action:"CANCEL",reason:"cancel"})).statusCode).toBe(409);
  expect((await patch({commandId:randomUUID(),expectedRevision:1,action:"COMPLETE"})).json().booking.state).toBe("COMPLETED");
  expect((await patch({commandId:randomUUID(),expectedRevision:0,action:"CANCEL",reason:"Cancelled"},adjacent.bookingId)).statusCode).toBe(200);
  expect((await post({...adjacent,bookingId:randomUUID()})).statusCode).toBe(201);
  const list=await app.inject({method:"GET",url:endpoint+q+"&from=2026-12-07T00:00:00.000Z&to=2026-12-08T00:00:00.000Z",headers:a.headers});
  expect(list.statusCode,list.body).toBe(200);
  expect(list.json().bookings).toHaveLength(3);
  const audit=(await pool.query("SELECT count(*)::int AS n FROM audit_events WHERE business_id=$1 AND entity_type='SALON_BOOKING'",[a.businessId])).rows[0];
  expect(audit.n).toBe(6);
  const ledger=(await pool.query(`SELECT (SELECT count(*)::int FROM sales WHERE business_id=$1) AS sales,
      (SELECT count(*)::int FROM payments WHERE business_id=$1) AS payments,
      (SELECT count(*)::int FROM inventory_movements WHERE business_id=$1) AS movements`,[a.businessId])).rows[0];
  expect(ledger).toEqual({sales:0,payments:0,movements:0});
 },30000);
});
