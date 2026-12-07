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
 return {headers,businessId:business.id as string,branchId:branch.id as string,staffId:staff.id,clientId:id};
}
describe("independently approved salon commission cash settlement",()=>{
 it("pays the verified collected service once, uses canonical expense and exposes later overpayment",async()=>{
  const a=await salon(),q="?businessId="+a.businessId+"&branchId="+a.branchId,endpoint="/v1/salon/commission-settlements";
  const worker=(await pool.query<{id:string}>("INSERT INTO staff(business_id,display_name,role) VALUES($1,'Synthetic stylist','STAFF') RETURNING id",[a.businessId])).rows[0]!.id;
  const draft={bookingId:randomUUID(),staffId:worker,chairCode:"CHAIR-1",serviceLabel:"Haircut",startsAt:"2026-12-07T09:00:00.000Z",endsAt:"2026-12-07T09:30:00.000Z"};
  expect((await app.inject({method:"POST",url:"/v1/salon/bookings"+q,headers:a.headers,payload:draft})).statusCode).toBe(201);
  for(const [expectedRevision,action] of [[0,"START"],[1,"COMPLETE"]]){
   const r=await app.inject({method:"PATCH",url:"/v1/salon/bookings/"+draft.bookingId+q,headers:a.headers,payload:{commandId:randomUUID(),expectedRevision,action}});expect(r.statusCode,r.body).toBe(200);
  }
  const item=await app.inject({method:"POST",url:"/v1/catalog/items",headers:a.headers,payload:{businessId:a.businessId,name:"Synthetic haircut",kind:"SERVICE",units:[{code:"service",label:"Service",canSell:true,defaultSalePriceMinor:10000}]}});
  expect(item.statusCode,item.body).toBe(201);
  const itemId=item.json().item.id,at=new Date().toISOString();
  const posted=await app.inject({method:"POST",url:"/v1/sync",headers:a.headers,payload:{mutations:[{clientId:a.clientId,clientMutationId:randomUUID(),businessId:a.businessId,branchId:a.branchId,mutationType:"SALE_CREATE",occurredAt:at,payload:{paymentMethod:"CASH",lines:[{itemId,saleUnitCode:"service",quantity:1}]}}]}});
  expect(posted.statusCode,posted.body).toBe(200);expect(posted.json().mutationResults[0].status,posted.body).toBe("APPLIED");
  const saleId=posted.json().mutationResults[0].result.saleId,lineId=(await pool.query<{id:string}>("SELECT id FROM sale_lines WHERE sale_id=$1",[saleId])).rows[0]!.id;
  const attribution={saleLineId:lineId,bookingId:draft.bookingId,commandId:randomUUID(),expectedRevision:0,rateBps:2500,reason:"Agreed service rate"};
  const attributed=await app.inject({method:"POST",url:"/v1/salon/service-attributions"+q,headers:a.headers,payload:attribution});expect(attributed.statusCode,attributed.body).toBe(201);
  const reviewKey=randomUUID(),registered=await app.inject({method:"POST",url:"/v1/auth/register",payload:{displayName:"Synthetic payout actor",email:reviewKey+"@tradeos.test",password:"TradeOS-Test-1234",platform:"WEB",deviceKey:reviewKey,appVersion:"test"}});
  expect(registered.statusCode,registered.body).toBe(201);
  const reviewerStaff=randomUUID(),reviewerHeaders={authorization:"Bearer "+registered.json().session.accessToken};
  await pool.query("INSERT INTO staff(id,business_id,display_name,role) VALUES($1,$2,'Synthetic payout actor','ADMIN')",[reviewerStaff,a.businessId]);
  await pool.query("INSERT INTO business_memberships(business_id,user_id,staff_id,role,status) VALUES($1,$2,$3,'ADMIN','ACTIVE')",[a.businessId,registered.json().user.id,reviewerStaff]);
  const from=new Date(Date.now()-86400000).toISOString(),to=new Date(Date.now()+86400000).toISOString(),read=()=>app.inject({method:"GET",url:endpoint+q+"&from="+encodeURIComponent(from)+"&to="+encodeURIComponent(to),headers:a.headers});
  const before=await read();expect(before.statusCode,before.body).toBe(200);expect(before.json().items[0]).toMatchObject({currentMinor:2500,collected:true,settlement:null});
  const approve={settlementId:randomUUID(),saleLineId:lineId,attributionRevision:1,expectedAmountMinor:2500,expectedRetainedMinor:10000,note:"Reviewed collected service"};
  const post=(path:string,payload:object,headers=a.headers)=>app.inject({method:"POST",url:endpoint+path+q,headers,payload});
  expect((await post("",{...approve,expectedAmountMinor:2499})).statusCode).toBe(409);
  const approvals=await Promise.all([post("",approve),post("",approve)]);expect(approvals.map(r=>r.statusCode).sort(),approvals.map(r=>r.body).join(";")).toEqual([200,201]);
  expect((await pool.query("SELECT count(*)::int AS n FROM expenses WHERE business_id=$1",[a.businessId])).rows[0].n).toBe(0);
  expect((await post("",{...approve,settlementId:randomUUID()})).statusCode).toBe(409);
  const moneyAccountId=(await pool.query<{money_account_id:string}>("SELECT money_account_id FROM money_account_defaults WHERE business_id=$1 AND branch_id=$2 AND method='CASH'",[a.businessId,a.branchId])).rows[0]!.money_account_id;
  const path="/"+approve.settlementId+"/decision",pay={commandId:randomUUID(),action:"PAY",moneyAccountId,note:"Physical cash handed to stylist",physicalConfirmed:true};
  expect((await post(path,pay)).statusCode).toBe(409);
  expect((await post(path,{...pay,physicalConfirmed:false},reviewerHeaders)).statusCode).toBe(400);
  const paid=await Promise.all([post(path,pay,reviewerHeaders),post(path,pay,reviewerHeaders)]);
  expect(paid.map(r=>r.statusCode).sort(),paid.map(r=>r.body).join(";")).toEqual([200,201]);
  expect(paid[0]!.json().settlement).toMatchObject({state:"PAY",amountMinor:2500,decisionStaffId:reviewerStaff});
  expect((await pool.query("SELECT count(*)::int AS n,sum(amount_minor)::int AS amount FROM expenses WHERE business_id=$1",[a.businessId])).rows[0]).toEqual({n:1,amount:2500});
  expect((await pool.query("SELECT count(*)::int AS n,sum(amount_delta_minor)::int AS net FROM cashbook_entries WHERE business_id=$1",[a.businessId])).rows[0]).toEqual({n:2,net:7500});
  expect((await read()).json().items[0]).toMatchObject({paidMinor:2500,overpaidMinor:0,payable:false});
  const returnId=(await pool.query<{id:string}>(`INSERT INTO return_cases(business_id,branch_id,original_sale_id,initiated_by_staff_id,approved_by_staff_id,status,reason,refund_method,currency_code,net_revenue_reversal_minor,tax_reversal_minor,refund_total_minor,client_mutation_id,created_at,completed_at)
    VALUES($1,$2,$3,$4,$4,'COMPLETED','Synthetic accepted partial service return','CASH','GHS',2000,0,2000,$5,now(),now()) RETURNING id`,[a.businessId,a.branchId,saleId,a.staffId,randomUUID()])).rows[0]!.id;
  await pool.query("INSERT INTO return_lines(return_case_id,original_sale_line_id,quantity,disposition,net_revenue_reversal_minor,tax_reversal_minor) VALUES($1,$2,0.2,'NOT_APPLICABLE',2000,0)",[returnId,lineId]);
  await pool.query("UPDATE sales SET status='PARTIALLY_REFUNDED' WHERE id=$1",[saleId]);
  expect((await read()).json().items[0]).toMatchObject({currentMinor:2000,paidMinor:2500,overpaidMinor:500,payable:false});
  expect((await post("",{...approve,settlementId:randomUUID(),expectedAmountMinor:2000,expectedRetainedMinor:8000})).statusCode).toBe(409);
  await expect(pool.query("UPDATE expenses SET amount_minor=amount_minor+1 WHERE id=$1",[paid[0]!.json().settlement.expenseId])).rejects.toThrow(/immutable/);
 },30000);
});
