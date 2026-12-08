import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { buildApp } from "../src/app.js";
import { createPool } from "../src/db.js";

const dbUrl=process.env.DATABASE_URL ?? "postgresql://tradeos:tradeos@127.0.0.1:5432/tradeos_ci";
const parsed=new URL(dbUrl);
if(!["localhost","127.0.0.1"].includes(parsed.hostname)||parsed.pathname!=="/tradeos_ci") throw new Error("Kitchen acceptance requires the disposable CI database");
process.env.DATABASE_URL=dbUrl;
const pool=createPool(),app=buildApp(pool);
beforeAll(async()=>{await app.ready();});
afterAll(async()=>{await app.close();await pool.end();});
async function register(){
  const id=randomUUID();
  const r=await app.inject({method:"POST",url:"/v1/auth/register",payload:{displayName:"Synthetic kitchen owner",email:id+"@tradeos.test",password:"TradeOS-Test-1234",platform:"WEB",deviceKey:id,appVersion:"test"}});
  expect(r.statusCode,r.body).toBe(201);
  return {authorization:"Bearer "+r.json().session.accessToken};
}
describe("restaurant preparation ticket persistence",()=>{
 it("isolates branches, serializes commands and preserves an auditable replay-safe preparation history",async()=>{
   const headers=await register(),outsider=await register();
   const onboard=await app.inject({method:"POST",url:"/v1/onboarding/business",headers,payload:{name:"Synthetic restaurant",businessType:"FOOD",branchName:"Main",currencyCode:"GHS"}});
   expect(onboard.statusCode,onboard.body).toBe(201);
   const {business,branch}=onboard.json(),businessId=business.id,branchId=branch.id;
   const query="?businessId="+businessId+"&branchId="+branchId;
   const url="/v1/kitchen/tickets";
   const payload={orderReference:"restaurant-order-001",pickupNumber:"R-00123",lines:[
     {id:"meal",station:"KITCHEN",name:"Waakye",quantity:2,modifiers:["No pepper"],allergyNote:"Peanut allergy"},
     {id:"drink",station:"BAR",name:"Beverage",quantity:1,modifiers:[],allergyNote:null},
   ]};
   expect((await app.inject({method:"GET",url:url+query})).statusCode).toBe(401);
   expect((await app.inject({method:"POST",url:url+query,headers:outsider,payload})).statusCode).toBe(403);
   expect((await app.inject({method:"GET",url:url+"?businessId="+businessId+"&branchId="+randomUUID(),headers})).statusCode).toBe(404);
   const create=()=>app.inject({method:"POST",url:url+query,headers,payload});
   const creations=await Promise.all([create(),create()]);
   expect(creations.map(r=>r.statusCode).sort()).toEqual([200,201]);
   const ticket=creations[0]!.json().ticket;
   expect(creations[1]!.json().ticket.id).toBe(ticket.id);
   expect((await app.inject({method:"POST",url:url+query,headers,payload:{...payload,pickupNumber:"changed"}})).statusCode).toBe(409);
   expect((await app.inject({method:"POST",url:url+query,headers,payload:{...payload,orderReference:"other"}})).statusCode).toBe(409);
   const patch=(body:object)=>app.inject({method:"PATCH",url:url+"/"+ticket.id+query,headers,payload:body});
   const first={commandId:randomUUID(),expectedRevision:0,action:"ACCEPT",station:"BAR"};
   const concurrent=await Promise.all([patch(first),patch(first)]);
   expect(concurrent.map(r=>r.statusCode)).toEqual([200,200]);
   expect(concurrent.map(r=>r.json().replayed).sort()).toEqual([false,true]);
   expect((await patch({...first,action:"START"})).statusCode).toBe(409);
   expect((await patch({commandId:randomUUID(),expectedRevision:0,action:"ACCEPT",station:"KITCHEN"})).statusCode).toBe(409);
   let revision=1;
   for(const [action,station] of [["START","BAR"],["READY","BAR"],["ACCEPT","KITCHEN"],["START","KITCHEN"],["READY","KITCHEN"],["SERVE","KITCHEN"],["SERVE","BAR"]]){
     const result=await patch({commandId:randomUUID(),expectedRevision:revision,action,station});
     expect(result.statusCode,result.body).toBe(200);
     expect(result.json().pickupBecameReady).toBe(revision===5); revision++;
   }
   const closed=await patch({commandId:randomUUID(),expectedRevision:revision,action:"CLOSE"});
   expect(closed.statusCode,closed.body).toBe(200);expect(closed.json().ticket.state).toBe("CLOSED");
   expect((await app.inject({method:"GET",url:url+query,headers})).json().tickets).toEqual([]);
   expect((await app.inject({method:"GET",url:url+query+"&includeClosed=true",headers})).json().tickets[0].revision).toBe(9);
   const audit=(await pool.query("SELECT count(*)::int AS n FROM audit_events WHERE business_id=$1 AND entity_type='KITCHEN_TICKET'",[businessId])).rows[0];
   expect(audit.n).toBe(10);
   const ledger=(await pool.query(`SELECT (SELECT count(*)::int FROM sales WHERE business_id=$1) AS sales,
      (SELECT count(*)::int FROM payments WHERE business_id=$1) AS payments,
      (SELECT count(*)::int FROM inventory_movements WHERE business_id=$1) AS movements`,[businessId])).rows[0];
   expect(ledger).toEqual({sales:0,payments:0,movements:0});
 },30000);
});
