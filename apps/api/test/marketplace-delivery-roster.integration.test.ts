import {randomUUID} from "node:crypto";
import {afterAll,beforeAll,describe,expect,it} from "vitest";
import {buildApp} from "../src/app.js";
import {createPool} from "../src/db.js";
const url=process.env.DATABASE_URL??"postgresql://tradeos:tradeos@127.0.0.1:5432/tradeos_ci";
if(!url.endsWith("/tradeos_ci")||!/@(127\.0\.0\.1|localhost):5432\//.test(url))throw Error("Isolated test database required");
process.env.DATABASE_URL=url;
const pool=createPool(),app=buildApp(pool);
const old=process.env.TRADEOS_MARKETPLACE_ENABLED,oldRoster=process.env.TRADEOS_MARKETPLACE_DELIVERY_ROSTER_ENABLED;
beforeAll(async()=>{await app.ready();});
afterAll(async()=>{if(old===undefined)delete process.env.TRADEOS_MARKETPLACE_ENABLED;else process.env.TRADEOS_MARKETPLACE_ENABLED=old;if(oldRoster===undefined)delete process.env.TRADEOS_MARKETPLACE_DELIVERY_ROSTER_ENABLED;else process.env.TRADEOS_MARKETPLACE_DELIVERY_ROSTER_ENABLED=oldRoster;await app.close();await pool.end();});
async function account(){
 const slug=randomUUID(),email=slug+"@tradeos.test";
 const r=await app.inject({method:"POST",url:"/v1/auth/register",payload:{displayName:"Synthetic delivery "+slug,email,password:"TradeOS-Test-1234!",platform:"WEB",deviceKey:slug,appVersion:"test"}});
 expect(r.statusCode,r.body).toBe(201);return {email,userId:r.json().user.id,headers:{authorization:"Bearer "+r.json().session.accessToken}};
}
async function owner(){
 const a=await account(),r=await app.inject({method:"POST",url:"/v1/onboarding/business",headers:a.headers,payload:{name:"Synthetic courier",businessType:"SERVICES",branchName:"Demo"}});
 expect(r.statusCode,r.body).toBe(201);const businessId=r.json().business.id,branchId=r.json().branch.id;return {...a,businessId,branchId,scope:"?businessId="+businessId+"&branchId="+branchId};
}
async function staff(a:Awaited<ReturnType<typeof owner>>){
 const rider=await account();
 const st=await app.inject({method:"POST",url:"/v1/staff",headers:a.headers,payload:{businessId:a.businessId,displayName:"Synthetic rider",email:rider.email,role:"STAFF"}});
 expect(st.statusCode,st.body).toBe(201);const staffId=st.json().staff.id;
 const inv=await app.inject({method:"POST",url:"/v1/staff/"+staffId+"/invitations",headers:a.headers,payload:{businessId:a.businessId}});expect(inv.statusCode,inv.body).toBe(201);
 const accept=await app.inject({method:"POST",url:"/v1/staff/invitations/accept",headers:rider.headers,payload:{acceptanceToken:inv.json().acceptanceToken}});expect(accept.statusCode,accept.body).toBe(200);return {...rider,staffId};
}
describe("delivery roster",()=>{
 it("enforces owner scope, enrolled rider self access, optimistic revisions and expiry",async()=>{
  process.env.TRADEOS_MARKETPLACE_ENABLED="true";delete process.env.TRADEOS_MARKETPLACE_DELIVERY_ROSTER_ENABLED;
  const a=await owner(),b=await owner(),r=await staff(a),other=await staff(b);
  const path="/v1/marketplace/delivery",list=(headers=a.headers,scope=a.scope)=>app.inject({method:"GET",url:path+"/roster"+scope,headers});
  expect((await list()).statusCode).toBe(404);
  process.env.TRADEOS_MARKETPLACE_DELIVERY_ROSTER_ENABLED="true";
  expect((await list({authorization:""})).statusCode).toBe(401);expect((await list(b.headers)).statusCode).toBe(403);expect((await list(r.headers)).statusCode).toBe(403);
  const body={expectedRevision:0,vehicleType:"MOTORBIKE",serviceArea:"Madina",enabled:true};
  const save=(payload:unknown=body,staffId=r.staffId,headers=a.headers,scope=a.scope)=>app.inject({method:"PUT",url:path+"/roster/"+staffId+scope,headers,payload});
  expect((await save(body,other.staffId)).statusCode).toBe(403);expect((await save({...body,vehicleType:["MOTORBIKE"]})).statusCode).toBe(400);expect((await save(body,r.staffId,r.headers)).statusCode).toBe(403);
  const results=await Promise.all([save(),save()]);expect(results.map(x=>x.statusCode).sort()).toEqual([200,409]);
  const created=results.find(x=>x.statusCode===200)!.json().rider;expect(created).toMatchObject({staffId:r.staffId,vehicleType:"MOTORBIKE",enabled:true,eligible:true,availability:"OFF_DUTY",revision:1});
  const self=(headers=r.headers,scope=a.scope)=>app.inject({method:"GET",url:path+"/me"+scope,headers});
  expect((await self(other.headers)).statusCode).toBe(403);expect((await self(a.headers)).statusCode).toBe(403);
  const duty=(expectedRevision:number,availability:unknown="AVAILABLE",headers=r.headers)=>app.inject({method:"POST",url:path+"/me/availability"+a.scope,headers,payload:{expectedRevision,availability}});
  expect((await duty(1,["AVAILABLE"])).statusCode).toBe(400);
  expect((await duty(1,"AVAILABLE",a.headers)).statusCode).toBe(403);
  const ready=await duty(1);expect(ready.statusCode,ready.body).toBe(200);expect(ready.json().rider).toMatchObject({availability:"AVAILABLE",revision:2});expect((await duty(1)).statusCode).toBe(409);
  expect((await list()).json().riders).toHaveLength(1);expect((await list()).json().dispatchEnabled).toBe(false);expect((await list()).body).not.toContain(r.email);
  await pool.query("UPDATE marketplace_delivery_riders SET availability_expires_at=now()-interval '1 second' WHERE id=$1",[created.id]);
  expect((await self()).json().rider).toMatchObject({availability:"OFF_DUTY",availabilityExpiresAt:null});
  expect((await duty(2)).statusCode).toBe(200);
  const disabled=await save({...body,expectedRevision:3,enabled:false});expect(disabled.statusCode,disabled.body).toBe(200);expect(disabled.json().rider).toMatchObject({enabled:false,availability:"OFF_DUTY",revision:4});
  expect((await self()).statusCode).toBe(404);expect((await duty(4)).statusCode).toBe(409);
  expect((await save({...body,expectedRevision:4})).statusCode).toBe(200);expect((await duty(5)).statusCode).toBe(200);
  await pool.query("UPDATE staff SET is_active=false WHERE id=$1",[r.staffId]);
  expect((await self()).statusCode).toBe(403);expect((await list()).json().riders[0]).toMatchObject({eligible:false,availability:"OFF_DUTY"});
  await expect(pool.query("INSERT INTO marketplace_delivery_riders(business_id,branch_id,staff_id,vehicle_type,service_area) VALUES($1,$2,$3,'VAN','QA')",[a.businessId,a.branchId,other.staffId])).rejects.toMatchObject({code:"23514",constraint:"marketplace_delivery_rider_scope_guard"});
  expect((await pool.query("SELECT count(*)::int AS n FROM audit_events WHERE business_id=$1 AND entity_type='DELIVERY_RIDER'",[a.businessId])).rows[0].n).toBe(6);
 },30000);
});
