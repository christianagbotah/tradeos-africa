import {afterAll,beforeAll,describe,expect,it} from "vitest";
import {randomUUID} from "node:crypto";
import {buildApp} from "../src/app.js";
import {createPool} from "../src/db.js";
const dbUrl=process.env.DATABASE_URL??"postgresql://tradeos:tradeos@127.0.0.1:5432/tradeos_ci";
const parsed=new URL(dbUrl);
if(!["localhost","127.0.0.1"].includes(parsed.hostname)||parsed.pathname!=="/tradeos_ci")throw new Error("Bar tab acceptance requires disposable CI database");
process.env.DATABASE_URL=dbUrl;
const pool=createPool(),app=buildApp(pool);
beforeAll(async()=>{await app.ready();});
afterAll(async()=>{await app.close();await pool.end();});
async function salon(){
 const id=randomUUID();
 const r=await app.inject({method:"POST",url:"/v1/auth/register",payload:{displayName:"Synthetic bar owner",email:id+"@tradeos.test",password:"TradeOS-Test-1234",platform:"WEB",deviceKey:id,appVersion:"test"}});
 expect(r.statusCode,r.body).toBe(201);
 const headers={authorization:"Bearer "+r.json().session.accessToken};
 const o=await app.inject({method:"POST",url:"/v1/onboarding/business",headers,payload:{name:"Synthetic bar",businessType:"DRINKING_SPOT",branchName:"Main",currencyCode:"GHS"}});
 expect(o.statusCode,o.body).toBe(201);
 const {business,branch}=o.json();
 const staff=(await pool.query<{id:string}>("SELECT id FROM staff WHERE business_id=$1 AND role='OWNER'",[business.id])).rows[0]!;
 return {headers,businessId:business.id as string,branchId:branch.id as string,staffId:staff.id,clientId:id};
}
describe("bar tab canonical credit settlement",()=>{
 it("links posted credit sales once, rejects unpaid close and closes only after actual payment",async()=>{
  const a=await salon(),b=await salon(),q="?businessId="+a.businessId+"&branchId="+a.branchId,endpoint="/v1/bar/tabs";
  const customerId=(await pool.query<{id:string}>("INSERT INTO customers(business_id,name,credit_limit_minor) VALUES($1,'Synthetic tab customer',50000) RETURNING id",[a.businessId])).rows[0]!.id;
  const customer2=(await pool.query<{id:string}>("INSERT INTO customers(business_id,name,credit_limit_minor) VALUES($1,'Other tab customer',50000) RETURNING id",[a.businessId])).rows[0]!.id;
  const create={tabId:randomUUID(),customerId,label:"Table A"};
  const post=(path:string,payload:object,headers=a.headers)=>app.inject({method:"POST",url:endpoint+path+q,headers,payload});
  expect((await post("",create,b.headers)).statusCode).toBe(403);
  const created=await Promise.all([post("",create),post("",create)]);
  expect(created.map(r=>r.statusCode).sort(),created.map(r=>r.body).join(";")).toEqual([200,201]);
  expect((await post("",{...create,tabId:randomUUID()})).statusCode).toBe(409);
  const other={tabId:randomUUID(),customerId:customer2,label:"Table B"};expect((await post("",other)).statusCode).toBe(201);
  const catalog=await app.inject({method:"POST",url:"/v1/catalog/items",headers:a.headers,payload:{businessId:a.businessId,name:"Synthetic bottled drink",kind:"PRODUCT",trackStock:true,stockUnitCode:"bottle",units:[{code:"bottle",label:"Bottle",canStock:true,canSell:true,canPurchase:true,defaultSalePriceMinor:500}],openingStock:{branchId:a.branchId,quantity:10}}});
  expect(catalog.statusCode,catalog.body).toBe(201);
  const itemId=catalog.json().item.id;
  const sync=async(mutationType:string,payload:object)=>{
   const r=await app.inject({method:"POST",url:"/v1/sync",headers:a.headers,payload:{mutations:[{clientId:a.clientId,clientMutationId:randomUUID(),businessId:a.businessId,branchId:a.branchId,mutationType,occurredAt:new Date().toISOString(),payload}]}});
   expect(r.statusCode,r.body).toBe(200);expect(r.json().mutationResults[0].status,r.body).toBe("APPLIED");return r.json().mutationResults[0].result;
  };
  const sale=await sync("SALE_CREATE",{customerId,paymentMethod:"CUSTOMER_CREDIT",lines:[{itemId,saleUnitCode:"bottle",quantity:2}]});
  expect(sale.totalMinor).toBe(1000);
  const candidates=await app.inject({method:"GET",url:endpoint+"/"+create.tabId+"/candidates"+q,headers:a.headers});expect(candidates.json().items).toMatchObject([{saleId:sale.saleId,openMinor:1000}]);
  expect((await post("/"+create.tabId+"/close",{commandId:randomUUID(),note:"Premature close"})).statusCode).toBe(409);
  const link={saleId:sale.saleId,commandId:randomUUID()},salePath="/"+create.tabId+"/sales";
  expect((await post("/"+other.tabId+"/sales",link)).statusCode).toBe(404);
  const links=await Promise.all([post(salePath,link),post(salePath,link)]);expect(links.map(r=>r.statusCode).sort(),links.map(r=>r.body).join(";")).toEqual([200,201]);
  expect(links[0]!.json().tab).toMatchObject({originalMinor:1000,openMinor:1000});
  expect((await post(salePath,{...link,commandId:randomUUID()})).statusCode).toBe(409);
  const close={commandId:randomUUID(),note:"Customer settled tab"},closePath="/"+create.tabId+"/close";
  expect((await post(closePath,close)).statusCode).toBe(409);
  const read=()=>app.inject({method:"GET",url:endpoint+q,headers:a.headers});
  await sync("CUSTOMER_PAYMENT_CREATE",{customerId,amountMinor:400,method:"CASH"});
  expect((await read()).json().tabs.find((t:any)=>t.tabId===create.tabId).openMinor).toBe(600);
  expect((await post(closePath,close)).statusCode).toBe(409);
  await sync("CUSTOMER_PAYMENT_CREATE",{customerId,amountMinor:600,method:"CASH"});
  const closed=await post(closePath,close);expect(closed.statusCode,closed.body).toBe(200);expect(closed.json().tab).toMatchObject({state:"CLOSED",openMinor:0});
  expect((await post(closePath,close)).json().replayed).toBe(true);
  expect((await post(salePath,link)).json().replayed).toBe(true);
  expect((await pool.query("SELECT count(*)::int AS n FROM sales WHERE business_id=$1",[a.businessId])).rows[0].n).toBe(1);
  expect((await pool.query("SELECT count(*)::int AS n,sum(amount_delta_minor)::int AS net FROM cashbook_entries WHERE business_id=$1",[a.businessId])).rows[0]).toEqual({n:2,net:1000});
  expect(Number((await pool.query("SELECT sum(quantity_delta) AS qty FROM inventory_movements WHERE business_id=$1 AND item_id=$2 AND location_type='AVAILABLE'",[a.businessId,itemId])).rows[0].qty)).toBe(8);
  await expect(pool.query("UPDATE bar_tab_sales SET linked_at=now() WHERE sale_id=$1",[sale.saleId])).rejects.toThrow(/immutable/);
  const direct={tabId:randomUUID(),customerId,label:"Direct checkout"};expect((await post("",direct)).statusCode).toBe(201);
  const payload={customerId,barTabId:direct.tabId,paymentMethod:"CUSTOMER_CREDIT",lines:[{itemId,saleUnitCode:"bottle",quantity:2}]};
  const make=(p:object)=>({clientId:a.clientId,clientMutationId:randomUUID(),businessId:a.businessId,branchId:a.branchId,mutationType:"SALE_CREATE",occurredAt:new Date().toISOString(),payload:p});
  const submit=async(m:ReturnType<typeof make>)=>{
   const r=await app.inject({method:"POST",url:"/v1/sync",headers:a.headers,payload:{mutations:[m]}});
   expect(r.statusCode,r.body).toBe(200);return r.json().mutationResults[0];
  };
  for(const invalid of [{...payload,barTabId:create.tabId},{...payload,barTabId:other.tabId},{...payload,barTabId:randomUUID()},{...payload,paymentMethod:"CASH"},{...payload,customerId:customer2}]){
   expect((await submit(make(invalid))).status).toBe("REJECTED");
  }
  const mutation=make(payload),posted=await Promise.all([submit(mutation),submit(mutation)]);
  expect(posted.map(x=>x.status)).toEqual(["APPLIED","APPLIED"]);
  expect(posted[0].result.saleId).toBe(posted[1].result.saleId);
  const directSale=posted[0].result.saleId;
  expect((await read()).json().tabs.find((t:any)=>t.tabId===direct.tabId)).toMatchObject({openMinor:1000,originalMinor:1000,sales:[{saleId:directSale,actorStaffId:a.staffId}]});
  expect((await app.inject({method:"GET",url:endpoint+"/"+direct.tabId+"/candidates"+q,headers:a.headers})).json().items).toEqual([]);
  expect((await post("/"+direct.tabId+"/close",{commandId:randomUUID(),note:"Unpaid direct tab"})).statusCode).toBe(409);
  expect((await pool.query("SELECT count(*)::int AS n FROM sales WHERE business_id=$1",[a.businessId])).rows[0].n).toBe(2);
  expect((await pool.query("SELECT count(*)::int AS n,sum(amount_delta_minor)::int AS net FROM cashbook_entries WHERE business_id=$1",[a.businessId])).rows[0]).toEqual({n:2,net:1000});
  expect(Number((await pool.query("SELECT sum(quantity_delta) AS qty FROM inventory_movements WHERE business_id=$1 AND item_id=$2 AND location_type='AVAILABLE'",[a.businessId,itemId])).rows[0].qty)).toBe(6);
  await sync("CUSTOMER_PAYMENT_CREATE",{customerId,amountMinor:1000,method:"CASH"});
  expect((await post("/"+direct.tabId+"/close",{commandId:randomUUID(),note:"Direct tab settled"})).statusCode).toBe(200);

 },30000);
});
