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
describe("salon service earnings evidence",()=>{
 it("attributes a posted service to its actual booked worker, handles returns and preserves corrections",async()=>{
  const a=await salon(),b=await salon(),q="?businessId="+a.businessId+"&branchId="+a.branchId;
  const bookings="/v1/salon/bookings",url="/v1/salon/service-attributions";
  const worker=(await pool.query<{id:string}>("INSERT INTO staff(business_id,display_name,role) VALUES($1,'Synthetic stylist','STAFF') RETURNING id",[a.businessId])).rows[0]!.id;
  const draft={bookingId:randomUUID(),staffId:worker,chairCode:"CHAIR-1",serviceLabel:"Haircut",startsAt:"2026-12-07T09:00:00.000Z",endsAt:"2026-12-07T09:30:00.000Z"};
  expect((await app.inject({method:"POST",url:bookings+q,headers:a.headers,payload:draft})).statusCode).toBe(201);
  const itemId=(await pool.query<{id:string}>("INSERT INTO catalog_items(business_id,name,kind,track_stock) VALUES($1,'Haircut','SERVICE',false) RETURNING id",[a.businessId])).rows[0]!.id;
  const saleId=(await pool.query<{id:string}>(`INSERT INTO sales(business_id,branch_id,cashier_staff_id,status,currency_code,subtotal_net_minor,tax_minor,total_minor,client_mutation_id,opened_at,completed_at)
    VALUES($1,$2,$3,'COMPLETED','GHS',10000,1000,11000,$4,'2026-12-07T09:30:00Z','2026-12-07T09:30:00Z') RETURNING id`,[a.businessId,a.branchId,a.staffId,randomUUID()])).rows[0]!.id;
  const lineId=(await pool.query<{id:string}>(`INSERT INTO sale_lines(sale_id,business_id,item_id,item_name_snapshot,item_kind,quantity,sale_unit_code,unit_net_minor,unit_tax_minor,line_net_minor,line_tax_minor,line_total_minor)
    VALUES($1,$2,$3,'Haircut','SERVICE',1,'service',10000,1000,10000,1000,11000) RETURNING id`,[saleId,a.businessId,itemId])).rows[0]!.id;
  const command={saleLineId:lineId,bookingId:draft.bookingId,commandId:randomUUID(),expectedRevision:0,rateBps:2500,reason:"Agreed service rate"};
  const post=(payload:object)=>app.inject({method:"POST",url:url+q,headers:a.headers,payload});
  expect((await app.inject({method:"POST",url:url+q,headers:b.headers,payload:command})).statusCode).toBe(403);
  expect((await post(command)).statusCode).toBe(404);
  for(const [revision,action] of [[0,"START"],[1,"COMPLETE"]]){
   const r=await app.inject({method:"PATCH",url:bookings+"/"+draft.bookingId+q,headers:a.headers,payload:{commandId:randomUUID(),expectedRevision:revision,action}});
   expect(r.statusCode,r.body).toBe(200);
  }
  const candidates=()=>app.inject({method:"GET",url:url+"/candidates"+q+"&from=2026-12-07T00:00:00.000Z&to=2026-12-08T00:00:00.000Z",headers:a.headers});
  const before=await candidates();expect(before.statusCode,before.body).toBe(200);
  expect(before.json().items).toEqual([{saleLineId:lineId,saleId,serviceLabel:"Haircut",saleCompletedAt:"2026-12-07T09:30:00.000Z",currencyCode:"GHS",netMinor:10000,revision:0,bookingId:null,staffId:null,rateBps:null}]);
  const result=await Promise.all([post(command),post(command)]);
  expect(result.map(r=>r.statusCode).sort()).toEqual([200,201]);
  expect(result[0]!.json().attribution.staffId).toBe(worker);
  expect((await post({...command,rateBps:3000})).statusCode).toBe(409);
  const report=()=>app.inject({method:"GET",url:url+q+"&from=2026-12-07T00:00:00.000Z&to=2026-12-08T00:00:00.000Z",headers:a.headers});
  const initial=await report();expect(initial.statusCode,initial.body).toBe(200);
  expect(initial.json().totals).toEqual([{staffId:worker,currencyCode:"GHS",serviceNetMinor:10000,estimatedCommissionMinor:2500,lineCount:1}]);
  expect(initial.json().payable).toBe(false);
  const returnId=(await pool.query<{id:string}>(`INSERT INTO return_cases(business_id,branch_id,original_sale_id,initiated_by_staff_id,approved_by_staff_id,status,reason,refund_method,currency_code,net_revenue_reversal_minor,tax_reversal_minor,refund_total_minor,client_mutation_id,created_at,completed_at)
    VALUES($1,$2,$3,$4,$4,'COMPLETED','Partial service refund','CASH','GHS',2000,200,2200,$5,'2026-12-07T11:00:00Z','2026-12-07T11:00:00Z') RETURNING id`,[a.businessId,a.branchId,saleId,a.staffId,randomUUID()])).rows[0]!.id;
  await pool.query("INSERT INTO return_lines(return_case_id,original_sale_line_id,quantity,disposition,net_revenue_reversal_minor,tax_reversal_minor) VALUES($1,$2,0.2,'NOT_APPLICABLE',2000,200)",[returnId,lineId]);
  await pool.query("UPDATE sales SET status='PARTIALLY_REFUNDED' WHERE id=$1",[saleId]);
  expect((await report()).json().totals[0].estimatedCommissionMinor).toBe(2000);
  const correction={...command,commandId:randomUUID(),expectedRevision:1,rateBps:3000,reason:"Approved correction"};
  expect((await post(correction)).statusCode).toBe(201);
  expect((await report()).json().totals[0].estimatedCommissionMinor).toBe(2400);
  expect((await candidates()).json().items[0]).toMatchObject({revision:2,bookingId:draft.bookingId,staffId:worker,rateBps:3000});
  expect((await post(command)).json().attribution.revision).toBe(1);
  expect((await report()).json().totals[0].estimatedCommissionMinor).toBe(2400);
  expect((await post({...correction,commandId:randomUUID()})).statusCode).toBe(409);
  expect((await pool.query("SELECT count(*)::int AS n FROM salon_service_attribution_events WHERE business_id=$1",[a.businessId])).rows[0].n).toBe(2);
  expect((await pool.query("SELECT count(*)::int AS n FROM audit_events WHERE business_id=$1 AND entity_type='SALON_SERVICE_LINE'",[a.businessId])).rows[0].n).toBe(2);
  expect((await pool.query("SELECT count(*)::int AS n FROM payments WHERE business_id=$1",[a.businessId])).rows[0].n).toBe(0);
 },30000);
});
