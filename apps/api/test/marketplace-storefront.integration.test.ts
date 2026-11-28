import {randomUUID} from "node:crypto";
import {afterAll,beforeAll,describe,expect,it} from "vitest";
import {buildApp} from "../src/app.js";
import {createPool} from "../src/db.js";
import {hashPassword} from "../src/auth/security.js";
const url=process.env.DATABASE_URL??"postgresql://tradeos:tradeos@127.0.0.1:5432/tradeos_ci";
if(!url.endsWith("/tradeos_ci")||!/@(127\.0\.0\.1|localhost):5432\//.test(url))throw Error("Isolated test database required");
process.env.DATABASE_URL=url;
const old=process.env.TRADEOS_MARKETPLACE_ENABLED,pool=createPool(),app=buildApp(pool),password="TradeOS-Test-1234";
beforeAll(async()=>{await app.ready();});
afterAll(async()=>{if(old===undefined)delete process.env.TRADEOS_MARKETPLACE_ENABLED;else process.env.TRADEOS_MARKETPLACE_ENABLED=old;await app.close();await pool.end();});
async function merchant(){
 const tag=randomUUID(),res=await app.inject({method:"POST",url:"/v1/auth/register",payload:{displayName:"Synthetic owner",email:tag+"@tradeos.test",password,platform:"WEB",deviceKey:tag,appVersion:"test"}});
 expect(res.statusCode,res.body).toBe(201);const headers={authorization:"Bearer "+res.json().session.accessToken};
 const b=await app.inject({method:"POST",url:"/v1/onboarding/business",headers,payload:{name:"Private business "+tag,businessType:"FOOD",branchName:"Main"}});
 expect(b.statusCode,b.body).toBe(201);const businessId=b.json().business.id,branchId=b.json().branch.id;
 const catalog=async(name:string)=>{
  const item=await app.inject({method:"POST",url:"/v1/catalog/items",headers,payload:{businessId,name,kind:"PREPARED_PRODUCT",trackStock:false,units:[{code:"plate",label:"Plate",canSell:true,defaultSalePriceMinor:1000}]}});
  expect(item.statusCode,item.body).toBe(201);return item.json().item.id as string;
 };
 const itemId=await catalog("Waakye"),privateId=await catalog("Private unlisted item");
 return {headers,businessId,branchId,itemId,privateId,scope:"?businessId="+businessId+"&branchId="+branchId};
}
async function admin(role:"SUPER_ADMIN"|"SUPPORT"){
 const tag=randomUUID(),email=tag+"@tradeos.test";
 await pool.query("INSERT INTO platform_users(email,display_name,role,is_active,password_hash) VALUES($1,'Synthetic reviewer',$2,true,$3)",[email,role,await hashPassword(password)]);
 const r=await app.inject({method:"POST",url:"/api/admin/session/login",payload:{identifier:email,password,platform:"WEB",deviceKey:tag}});
 expect(r.statusCode,r.body).toBe(200);const raw=r.headers["set-cookie"];return {cookie:(Array.isArray(raw)?raw[0]:raw)!.split(";")[0]!};
}
describe("opt-in marketplace storefronts",()=>{
 it("gates publishing, isolates tenants, exposes only explicitly approved current units, and pauses immediately",async()=>{
  const path="/v1/marketplace/merchant/storefront",publicPath="/v1/marketplace/storefronts",adminPath="/api/admin/marketplace/storefronts";
  delete process.env.TRADEOS_MARKETPLACE_ENABLED;
  expect((await app.inject({method:"GET",url:publicPath})).statusCode).toBe(404);
  process.env.TRADEOS_MARKETPLACE_ENABLED="true";
  const a=await merchant(),b=await merchant(),reviewer=await admin("SUPER_ADMIN"),support=await admin("SUPPORT");
  const payload={expectedRevision:0,name:"Synthetic Waakye Vendor",category:"FOOD",locality:"Synthetic community",description:"Prepared food",pickup:true,delivery:false,visit:false,units:[{itemId:a.itemId,unitCode:"plate"}],submitForReview:true};
  const save=(p:unknown,headers=a.headers,scope=a.scope)=>app.inject({method:"PUT",url:path+scope,headers,payload:p});
  expect((await save(payload,b.headers)).statusCode).toBe(403);
  expect((await save({...payload,units:[{itemId:b.itemId,unitCode:"plate"}]})).statusCode).toBe(400);
  expect((await save({...payload,public:true})).statusCode).toBe(400);
  expect((await save(payload,a.headers,"?businessId="+a.businessId+"&branchId="+b.branchId)).statusCode).toBe(403);
  const saved=await save(payload);expect(saved.statusCode,saved.body).toBe(200);
  const store=saved.json().storefront,sid=store.id;expect(store).toMatchObject({state:"PENDING",revision:1});
  expect((await save(payload)).statusCode).toBe(409);
  expect((await app.inject({method:"GET",url:publicPath+"/"+sid})).statusCode).toBe(404);
  const review=(headers:typeof reviewer,rev:number,decision="APPROVED")=>app.inject({method:"POST",url:adminPath+"/"+sid+"/review",headers,payload:{expectedRevision:rev,decision,reason:"Synthetic storefront content reviewed"}});
  expect((await app.inject({method:"GET",url:adminPath})).statusCode).toBe(401);
  expect((await review(support,1)).statusCode).toBe(403);
  expect((await app.inject({method:"GET",url:adminPath,headers:reviewer})).json().storefronts.some((x:{id:string})=>x.id===sid)).toBe(true);
  expect((await review(reviewer,0)).statusCode).toBe(409);
  const approved=await review(reviewer,1);expect(approved.statusCode,approved.body).toBe(200);
  const detail=await app.inject({method:"GET",url:publicPath+"/"+sid});expect(detail.statusCode,detail.body).toBe(200);
  expect(detail.headers["cache-control"]).toBe("no-store");
  expect(detail.json()).toMatchObject({storefront:{id:sid,name:payload.name},units:[{name:"Waakye",unitLabel:"Plate",priceMinor:1000}],availability:"CONFIRM_WITH_VENDOR",orderingEnabled:false});
  for(const secret of [a.businessId,a.branchId,a.itemId,a.privateId,"Private unlisted item","businessId","branchId","itemId","trackStock","unitCode"])expect(detail.body).not.toContain(secret);
  const listing=await app.inject({method:"GET",url:publicPath+"?category=FOOD&locality=Synthetic%20community"});expect(listing.json().storefronts.some((x:{id:string})=>x.id===sid)).toBe(true);
  await pool.query("UPDATE catalog_item_units SET default_sale_price_minor=1200 WHERE item_id=$1",[a.itemId]);
  expect((await app.inject({method:"GET",url:publicPath+"/"+sid})).json().units).toEqual([]);
  const update=await save({...payload,expectedRevision:2});expect(update.statusCode,update.body).toBe(200);
  expect((await review(reviewer,2)).statusCode).toBe(409);
  expect((await review(reviewer,3)).statusCode).toBe(200);
  expect((await app.inject({method:"GET",url:publicPath+"/"+sid})).json().units[0].priceMinor).toBe(1200);
  await pool.query("UPDATE branches SET is_active=false WHERE id=$1",[a.branchId]);
  expect((await app.inject({method:"GET",url:publicPath+"/"+sid})).statusCode).toBe(404);
  await pool.query("UPDATE branches SET is_active=true WHERE id=$1",[a.branchId]);
  expect((await app.inject({method:"POST",url:path+"/pause"+a.scope,headers:a.headers,payload:{expectedRevision:4}})).statusCode).toBe(200);
  expect((await app.inject({method:"GET",url:publicPath+"/"+sid})).statusCode).toBe(404);
  expect((await pool.query("SELECT event_type FROM marketplace_storefront_audit WHERE storefront_id=$1 ORDER BY revision",[sid])).rows.map(x=>x.event_type)).toEqual(["SUBMITTED","APPROVED","SUBMITTED","APPROVED","PAUSED"]);
 },30000);
});
