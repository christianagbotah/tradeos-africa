import {afterAll,beforeAll,describe,expect,it} from "vitest";
import {randomUUID} from "node:crypto";
import {buildApp} from "../src/app.js";
import {createPool} from "../src/db.js";
const dbUrl=process.env.DATABASE_URL??"postgresql://tradeos:tradeos@127.0.0.1:5432/tradeos_ci";
const parsed=new URL(dbUrl);
if(!["localhost","127.0.0.1"].includes(parsed.hostname)||parsed.pathname!=="/tradeos_ci")throw new Error("Salon tip acceptance requires disposable CI database");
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
 return {headers,businessId:business.id as string,branchId:branch.id as string,staffId:staff.id,clientId:id};
}
describe("cash tips held for staff",()=>{
 it("records actual tips once as liability, pays full receipt once, and never creates sale or expense",async()=>{
  const a=await salon(),b=await salon(),q="?businessId="+a.businessId+"&branchId="+a.branchId,endpoint="/v1/salon/tips";
  const worker=(await pool.query<{id:string}>("INSERT INTO staff(business_id,display_name,role) VALUES($1,'Synthetic stylist','STAFF') RETURNING id",[a.businessId])).rows[0]!.id;
  const draft={bookingId:randomUUID(),staffId:worker,chairCode:"CHAIR-1",serviceLabel:"Haircut",startsAt:"2026-12-07T09:00:00.000Z",endsAt:"2026-12-07T09:30:00.000Z"};
  expect((await app.inject({method:"POST",url:"/v1/salon/bookings"+q,headers:a.headers,payload:draft})).statusCode).toBe(201);
  const moneyAccountId=(await pool.query<{money_account_id:string}>("SELECT money_account_id FROM money_account_defaults WHERE business_id=$1 AND branch_id=$2 AND method='CASH'",[a.businessId,a.branchId])).rows[0]!.money_account_id;
  const receive={bookingId:draft.bookingId,moneyAccountId,commandId:randomUUID(),amountMinor:1500,note:"Separate cash tip received",physicalConfirmed:true};
  const post=(path:string,payload:object,headers=a.headers)=>app.inject({method:"POST",url:endpoint+path+q,headers,payload});
  expect((await post("",receive,b.headers)).statusCode).toBe(403);
  expect((await post("",receive)).statusCode).toBe(404);
  for(const [expectedRevision,action] of [[0,"START"],[1,"COMPLETE"]]){
   const r=await app.inject({method:"PATCH",url:"/v1/salon/bookings/"+draft.bookingId+q,headers:a.headers,payload:{commandId:randomUUID(),expectedRevision,action}});expect(r.statusCode,r.body).toBe(200);
  }
  expect((await post("",{...receive,physicalConfirmed:false})).statusCode).toBe(400);
  const receipts=await Promise.all([post("",receive),post("",receive)]);
  expect(receipts.map(r=>r.statusCode).sort(),receipts.map(r=>r.body).join(";")).toEqual([200,201]);
  const receiptId=receipts[0]!.json().receipt.receiptId;
  expect(receipts[0]!.json().receipt).toMatchObject({staffId:worker,amountMinor:1500,payoutId:null});
  expect((await post("",{...receive,amountMinor:1501})).statusCode).toBe(409);
  const read=()=>app.inject({method:"GET",url:endpoint+q,headers:a.headers});
  expect((await read()).json().totals).toEqual([{staffId:worker,currencyCode:"GHS",receivedMinor:1500,paidMinor:0,liabilityMinor:1500,salesRevenueMinor:0,expenseMinor:0}]);
  const pay={commandId:randomUUID(),expectedAmountMinor:1500,note:"Cash tip physically handed to stylist",physicalConfirmed:true},path="/"+receiptId+"/pay";
  expect((await post(path,{...pay,expectedAmountMinor:1499})).statusCode).toBe(409);
  expect((await post(path,{...pay,physicalConfirmed:false})).statusCode).toBe(400);
  const paid=await Promise.all([post(path,pay),post(path,pay)]);
  expect(paid.map(r=>r.statusCode).sort(),paid.map(r=>r.body).join(";")).toEqual([200,201]);
  expect(paid[0]!.json().receipt.payoutId).toBeTruthy();
  expect((await post(path,{...pay,commandId:randomUUID()})).statusCode).toBe(409);
  expect((await read()).json().totals[0]).toMatchObject({receivedMinor:1500,paidMinor:1500,liabilityMinor:0});
  expect((await pool.query("SELECT count(*)::int AS n,sum(amount_delta_minor)::int AS net FROM cashbook_entries WHERE business_id=$1",[a.businessId])).rows[0]).toEqual({n:2,net:0});
  expect((await pool.query("SELECT (SELECT count(*)::int FROM sales WHERE business_id=$1) AS sales,(SELECT count(*)::int FROM expenses WHERE business_id=$1) AS expenses",[a.businessId])).rows[0]).toEqual({sales:0,expenses:0});
  await expect(pool.query("UPDATE cashbook_entries SET amount_delta_minor=amount_delta_minor+1 WHERE business_id=$1 AND entry_type='SALON_TIP_RECEIPT'",[a.businessId])).rejects.toThrow(/immutable/);
 },30000);
});
