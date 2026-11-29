import {randomUUID} from "node:crypto";
import {pickupCashMinor,pickupAvailabilityLabel,decodePickupRecovery,pickupRecoveryKey,pickupRetryFresh,pickupMatchesRecovery} from "@tradeos/contracts";
import {afterAll,beforeAll,describe,expect,it} from "vitest";
import {buildApp} from "../src/app.js";
import {createPool} from "../src/db.js";
import {hashPassword} from "../src/auth/security.js";
const url=process.env.DATABASE_URL??"postgresql://tradeos:tradeos@127.0.0.1:5432/tradeos_ci";
if(!url.endsWith("/tradeos_ci")||!/@(127\.0\.0\.1|localhost):5432\//.test(url))throw Error("Isolated test database required");
process.env.DATABASE_URL=url;
const oldPickup=process.env.TRADEOS_MARKETPLACE_PICKUP_REQUESTS_ENABLED;
const oldCash=process.env.TRADEOS_MARKETPLACE_CASH_COLLECTION_ENABLED;
const oldHolds=process.env.TRADEOS_MARKETPLACE_STOCK_HOLDS_ENABLED;
const old=process.env.TRADEOS_MARKETPLACE_ENABLED,pool=createPool(),app=buildApp(pool),password="TradeOS-Test-1234";
beforeAll(async()=>{await app.ready();});
afterAll(async()=>{if(old===undefined)delete process.env.TRADEOS_MARKETPLACE_ENABLED;else process.env.TRADEOS_MARKETPLACE_ENABLED=old;if(oldPickup===undefined)delete process.env.TRADEOS_MARKETPLACE_PICKUP_REQUESTS_ENABLED;else process.env.TRADEOS_MARKETPLACE_PICKUP_REQUESTS_ENABLED=oldPickup;if(oldHolds===undefined)delete process.env.TRADEOS_MARKETPLACE_STOCK_HOLDS_ENABLED;else process.env.TRADEOS_MARKETPLACE_STOCK_HOLDS_ENABLED=oldHolds;if(oldCash===undefined)delete process.env.TRADEOS_MARKETPLACE_CASH_COLLECTION_ENABLED;else process.env.TRADEOS_MARKETPLACE_CASH_COLLECTION_ENABLED=oldCash;await app.close();await pool.end();});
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
 return {headers,businessId,branchId,itemId,privateId,deviceKey:tag,scope:"?businessId="+businessId+"&branchId="+branchId};
}
async function admin(role:"SUPER_ADMIN"|"SUPPORT"){
 const tag=randomUUID(),email=tag+"@tradeos.test";
 await pool.query("INSERT INTO platform_users(email,display_name,role,is_active,password_hash) VALUES($1,'Synthetic reviewer',$2,true,$3)",[email,role,await hashPassword(password)]);
 const r=await app.inject({method:"POST",url:"/api/admin/session/login",payload:{identifier:email,password,platform:"WEB",deviceKey:tag}});
 expect(r.statusCode,r.body).toBe(200);const raw=r.headers["set-cookie"];return {cookie:(Array.isArray(raw)?raw[0]:raw)!.split(";")[0]!};
}
describe("durable pickup recovery",()=>{
 it("preserves exact public request input, isolates buyer keys and rejects unsafe drafts",()=>{
  const uid=randomUUID(),other=randomUUID(),now=1700000000000;
  const input={storefrontId:randomUUID(),clientRequestId:randomUUID(),currencyCode:"GHS",lines:[{unitId:randomUUID(),quantity:2,expectedPriceMinor:7200}]};
  const record={version:1,createdAt:now,input};
  expect(decodePickupRecovery(JSON.stringify({...record,accessToken:"not persisted",input:{...input,email:"ignored@example.test"}}))).toEqual(record);
  expect(pickupRecoveryKey(uid)).not.toBe(pickupRecoveryKey(other));expect(()=>pickupRecoveryKey("invalid")).toThrow();
  expect(decodePickupRecovery(null)).toBeNull();expect(()=>decodePickupRecovery("{")).toThrow();
  expect(pickupRetryFresh(decodePickupRecovery(JSON.stringify(record))!,now+1799999)).toBe(true);
  expect(pickupRetryFresh(decodePickupRecovery(JSON.stringify(record))!,now+1800000)).toBe(false);
  expect(pickupRetryFresh(decodePickupRecovery(JSON.stringify(record))!,now-1)).toBe(false);
  const safe=decodePickupRecovery(JSON.stringify(record))!;
  const posted={id:randomUUID(),storefrontId:input.storefrontId,currencyCode:"GHS",state:"REQUESTED",subtotalMinor:14400,lines:[{unitId:input.lines[0]!.unitId,quantity:2,unitPriceMinor:7200,lineTotalMinor:14400}]};
  expect(pickupMatchesRecovery(posted,safe)).toBe(true);
  expect(pickupMatchesRecovery(undefined,safe)).toBe(false);expect(pickupMatchesRecovery({...posted,subtotalMinor:1},safe)).toBe(false);expect(pickupMatchesRecovery({...posted,storefrontId:randomUUID()},safe)).toBe(false);
  for(const lines of [[],[{...input.lines[0],quantity:100}],[{...input.lines[0],expectedPriceMinor:1.1}],[input.lines[0],input.lines[0]]])
   expect(()=>decodePickupRecovery(JSON.stringify({...record,input:{...input,lines}}))).toThrow();
 });
});
describe("pickup quantity and cash presentation",()=>{
 it("distinguishes the order cap from actual stock and parses cash without rounding",()=>{
  expect(pickupAvailabilityLabel(99)).toBe("99+ available (max 99 per request)");expect(pickupAvailabilityLabel(2)).toBe("2 available");expect(pickupAvailabilityLabel(0)).toBe("Out of stock");expect(pickupAvailabilityLabel(null)).toBe("Availability unverified");
  expect(pickupCashMinor("72.00")).toBe(7200);expect(pickupCashMinor("0.01")).toBe(1);expect(pickupCashMinor("1.2")).toBe(120);
  for(const invalid of ["","0","-1","1.234","1e2","1,000","NaN","99999999999999.99"])expect(pickupCashMinor(invalid)).toBeNull();
 });
});
describe("opt-in marketplace storefronts",()=>{
 it("gates publishing, isolates tenants, exposes only explicitly approved current units, and pauses immediately",async()=>{
  const path="/v1/marketplace/merchant/storefront",publicPath="/v1/marketplace/storefronts",adminPath="/api/admin/marketplace/storefronts";
  delete process.env.TRADEOS_MARKETPLACE_ENABLED;
  expect((await app.inject({method:"GET",url:publicPath})).statusCode).toBe(404);
  process.env.TRADEOS_MARKETPLACE_ENABLED="true";
  const a=await merchant(),b=await merchant(),reviewer=await admin("SUPER_ADMIN"),support=await admin("SUPPORT");
  const payload={expectedRevision:0,name:"Synthetic Waakye Vendor",category:"FOOD",locality:"Synthetic community",description:"Prepared food",pickup:true,delivery:false,visit:false,units:[{itemId:a.itemId,unitCode:"plate"}],submitForReview:true,location:{latitude:5.60371,longitude:-0.18701,publicLocationConsent:true}};
  const save=(p:unknown,headers=a.headers,scope=a.scope)=>app.inject({method:"PUT",url:path+scope,headers,payload:p});
  expect((await save(payload,b.headers)).statusCode).toBe(403);
  expect((await save({...payload,units:[{itemId:b.itemId,unitCode:"plate"}]})).statusCode).toBe(400);
  expect((await save({...payload,public:true})).statusCode).toBe(400);
  expect((await save(payload,a.headers,"?businessId="+a.businessId+"&branchId="+b.branchId)).statusCode).toBe(403);
  expect((await save({...payload,location:{...payload.location,publicLocationConsent:false}})).statusCode).toBe(400);
  const saved=await save(payload);expect(saved.statusCode,saved.body).toBe(200);
  const store=saved.json().storefront,sid=store.id;expect(store).toMatchObject({state:"PENDING",revision:1});
  await expect(pool.query("INSERT INTO marketplace_storefront_units(storefront_id,item_id,unit_code,item_name,unit_label,item_kind,price_minor,business_id) VALUES($1,$2,'plate','Foreign item','Plate','PREPARED_PRODUCT',1000,$3)",[sid,b.itemId,a.businessId])).rejects.toMatchObject({code:"23503"});
  expect((await save(payload)).statusCode).toBe(409);
  expect((await app.inject({method:"GET",url:publicPath+"/"+sid})).statusCode).toBe(404);
  const review=(headers:typeof reviewer,rev:number,decision:unknown="APPROVED")=>app.inject({method:"POST",url:adminPath+"/"+sid+"/review",headers,payload:{expectedRevision:rev,decision,reason:"Synthetic storefront content reviewed"}});
  expect((await app.inject({method:"GET",url:adminPath})).statusCode).toBe(401);
  expect((await review(support,1)).statusCode).toBe(403);
  expect((await app.inject({method:"GET",url:adminPath,headers:reviewer})).json().storefronts.some((x:{id:string})=>x.id===sid)).toBe(true);
  expect((await review(reviewer,0)).statusCode).toBe(409);
  for(const invalid of [["APPROVED"],["REJECTED"],{decision:"APPROVED"},true,null,123])expect((await review(reviewer,1,invalid)).statusCode).toBe(400);
  expect((await app.inject({method:"GET",url:publicPath+"/"+sid})).statusCode).toBe(404);
  const approved=await review(reviewer,1);expect(approved.statusCode,approved.body).toBe(200);
  const detail=await app.inject({method:"GET",url:publicPath+"/"+sid});expect(detail.statusCode,detail.body).toBe(200);
  expect(detail.headers["cache-control"]).toBe("no-store");
  expect(detail.json()).toMatchObject({storefront:{id:sid,name:payload.name},units:[{name:"Waakye",unitLabel:"Plate",priceMinor:1000}],availability:"CONFIRM_WITH_VENDOR",orderingEnabled:false});
  for(const secret of [a.businessId,a.branchId,a.itemId,a.privateId,"Private unlisted item","businessId","branchId","itemId","trackStock","unitCode"])expect(detail.body).not.toContain(secret);
  const listing=await app.inject({method:"GET",url:publicPath+"?category=FOOD&locality=Synthetic%20community"});expect(listing.json().storefronts.some((x:{id:string})=>x.id===sid)).toBe(true);
  const near=(latitude:number,longitude:number,extra={})=>app.inject({method:"POST",url:"/v1/marketplace/nearby",payload:{latitude,longitude,radiusKm:5,search:"Waakye",...extra}});
  const nearby=await near(5.604,-0.187);expect(nearby.statusCode,nearby.body).toBe(200);
  expect(nearby.json().distanceType).toBe("APPROXIMATE_STRAIGHT_LINE");
  expect(nearby.json().storefronts).toContainEqual(expect.objectContaining({id:sid,distanceKm:0}));
  expect(nearby.body).not.toContain("latitude");expect(nearby.body).not.toContain("longitude");
  expect((await near(6.7,-1.6)).json().storefronts.some((x:{id:string})=>x.id===sid)).toBe(false);
  expect((await near(91,0)).statusCode).toBe(400);
  expect((await near(5.604,-0.187,{radiusKm:100})).statusCode).toBe(400);
  expect((await app.inject({method:"GET",url:publicPath+"?search=Waakye"})).json().storefronts.some((x:{id:string})=>x.id===sid)).toBe(true);
  expect((await app.inject({method:"GET",url:publicPath+"?search=Private%20unlisted%20item"})).json().storefronts.some((x:{id:string})=>x.id===sid)).toBe(false);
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

describe("customer pickup requests remain separate from commerce posting",()=>{
 it("isolates buyers and merchant branches, checks current prices, replays safely and records decisions exactly once",async()=>{
  process.env.TRADEOS_MARKETPLACE_ENABLED="true";
  delete process.env.TRADEOS_MARKETPLACE_PICKUP_REQUESTS_ENABLED;
  const buyerPath="/v1/marketplace/pickup-requests",inbox="/v1/marketplace/merchant/pickup-requests";
  const buyer=async()=>{
   const tag=randomUUID(),r=await app.inject({method:"POST",url:"/v1/auth/register",payload:{displayName:"Synthetic buyer",email:tag+"@tradeos.test",password,platform:"WEB",deviceKey:tag,appVersion:"test"}});
   expect(r.statusCode,r.body).toBe(201);return {authorization:"Bearer "+r.json().session.accessToken};
  };
  const customer=await buyer(),other=await buyer(),a=await merchant(),b=await merchant(),reviewer=await admin("SUPER_ADMIN");
  expect((await app.inject({method:"GET",url:buyerPath,headers:customer})).statusCode).toBe(404);
  expect((await app.inject({method:"GET",url:"/v1/marketplace/pickup-capabilities"})).json()).toEqual({pickupRequestsEnabled:false});
  process.env.TRADEOS_MARKETPLACE_PICKUP_REQUESTS_ENABLED="true";
  expect((await app.inject({method:"GET",url:"/v1/marketplace/pickup-capabilities"})).json()).toEqual({pickupRequestsEnabled:true});
  const tracked=await app.inject({method:"POST",url:"/v1/catalog/items",headers:a.headers,payload:{businessId:a.businessId,name:"Synthetic pickup item",kind:"PRODUCT",trackStock:true,stockUnitCode:"plate",units:[{code:"plate",label:"Plate",canSell:true,canStock:true,canPurchase:true,defaultSalePriceMinor:1000}],openingStock:{branchId:a.branchId,quantity:5}}});
  expect(tracked.statusCode,tracked.body).toBe(201);const trackedId=tracked.json().item.id;
  const draft=await app.inject({method:"PUT",url:"/v1/marketplace/merchant/storefront"+a.scope,headers:a.headers,payload:{expectedRevision:0,name:"Synthetic pickup",category:"FOOD",locality:"QA community",description:"Pickup only",pickup:true,delivery:false,visit:false,units:[{itemId:trackedId,unitCode:"plate"}],submitForReview:true}});
  expect(draft.statusCode,draft.body).toBe(200);const sid=draft.json().storefront.id;
  const approved=await app.inject({method:"POST",url:"/api/admin/marketplace/storefronts/"+sid+"/review",headers:reviewer,payload:{expectedRevision:1,decision:"APPROVED",reason:"Synthetic pickup storefront reviewed"}});
  expect(approved.statusCode,approved.body).toBe(200);
  const details=await app.inject({method:"GET",url:"/v1/marketplace/storefronts/"+sid});
  const unitId=details.json().units[0].id;
  const payload={storefrontId:sid,clientRequestId:randomUUID(),currencyCode:"GHS",lines:[{unitId,quantity:2,expectedPriceMinor:1000}]};
  const submit=(body:unknown,headers=customer)=>app.inject({method:"POST",url:buyerPath,headers,payload:body});
  expect((await submit(payload,{} as typeof customer)).statusCode).toBe(401);
  expect((await submit(payload,a.headers)).statusCode).toBe(403);
  expect((await submit({...payload,subtotalMinor:1})).statusCode).toBe(400);
  expect((await submit({...payload,currencyCode:"USD"})).statusCode).toBe(409);
  expect((await submit({...payload,lines:[{unitId,quantity:2,expectedPriceMinor:999}]})).statusCode).toBe(409);
  expect((await submit({...payload,lines:[{unitId,quantity:0,expectedPriceMinor:1000}]})).statusCode).toBe(400);
  expect((await submit({...payload,lines:[...payload.lines,...payload.lines]})).statusCode).toBe(400);
  const [first,second]=await Promise.all([submit(payload),submit(payload)]);
  expect(first.statusCode,first.body).toBe(200);expect(second.statusCode,second.body).toBe(200);
  const order=first.json().request,oid=order.id;
  expect(second.json().request.id).toBe(oid);
  expect([first.json().replayed,second.json().replayed].sort()).toEqual([false,true]);
  const pending=await app.inject({method:"GET",url:inbox+"/summary"+a.scope,headers:a.headers});
  expect(pending.json()).toMatchObject({businessId:a.businessId,branchId:a.branchId,pendingCount:1});
  expect((await app.inject({method:"GET",url:inbox+"/summary"+a.scope,headers:b.headers})).statusCode).toBe(403);
  expect((await app.inject({method:"GET",url:inbox+"/summary"+b.scope,headers:b.headers})).json().pendingCount).toBe(0);
  expect(order).toMatchObject({state:"REQUESTED",revision:1,subtotalMinor:2000,stockReserved:true,paymentEnabled:false,finalTotalConfirmed:false,lines:[{quantity:2,unitPriceMinor:1000,lineTotalMinor:2000}]});
  for(const secret of ["buyerUserId","businessId","branchId",a.businessId,a.branchId,trackedId])expect(first.body).not.toContain(secret);
  expect((await submit({...payload,lines:[{unitId,quantity:3,expectedPriceMinor:1000}]})).statusCode).toBe(409);
  expect((await app.inject({method:"GET",url:buyerPath+"/"+oid,headers:other})).statusCode).toBe(404);
  expect((await app.inject({method:"GET",url:buyerPath,headers:other})).json().requests).toEqual([]);
  expect((await app.inject({method:"GET",url:inbox+a.scope,headers:b.headers})).statusCode).toBe(403);
  expect((await app.inject({method:"GET",url:inbox+b.scope,headers:b.headers})).json().requests).toEqual([]);
  expect((await app.inject({method:"GET",url:inbox+a.scope,headers:a.headers})).json().requests[0].id).toBe(oid);
  const decide=(decision:string,revision:number,headers=a.headers,scope=a.scope)=>app.inject({method:"POST",url:inbox+"/"+oid+"/decision"+scope,headers,payload:{decision,expectedRevision:revision}});
  expect((await decide("ACKNOWLEDGED",1,b.headers,b.scope)).statusCode).toBe(404);
  await pool.query("UPDATE catalog_item_units SET default_sale_price_minor=1100 WHERE item_id=$1",[trackedId]);
  expect((await decide("ACKNOWLEDGED",1)).statusCode).toBe(409);
  await pool.query("UPDATE catalog_item_units SET default_sale_price_minor=1000 WHERE item_id=$1",[trackedId]);
  const acknowledged=await decide("ACKNOWLEDGED",1);expect(acknowledged.statusCode,acknowledged.body).toBe(200);
  expect(acknowledged.json().request).toMatchObject({state:"ACKNOWLEDGED",revision:2,stockReserved:true,paymentEnabled:false});
  expect((await decide("ACKNOWLEDGED",1)).json().replayed).toBe(true);
  const cancel=(headers=customer,expectedRevision=2)=>app.inject({method:"POST",url:buyerPath+"/"+oid+"/cancel",headers,payload:{expectedRevision}});
  expect((await cancel(other)).statusCode).toBe(404);
  expect((await cancel(customer,1)).statusCode).toBe(409);
  expect((await cancel()).json().request.state).toBe("CANCELLED");
  expect((await cancel()).json().replayed).toBe(true);
  expect((await decide("DECLINED",3)).statusCode).toBe(409);
  expect((await pool.query("SELECT state FROM marketplace_pickup_request_events WHERE request_id=$1 ORDER BY revision",[oid])).rows.map(x=>x.state)).toEqual(["REQUESTED","ACKNOWLEDGED","CANCELLED"]);
  const events=await pool.query("SELECT event_type,payload,published_at FROM outbox_events WHERE aggregate_type='MARKETPLACE_PICKUP_REQUEST' AND aggregate_id=$1 AND business_id=$2 AND branch_id=$3 ORDER BY (payload->>'revision')::int",[oid,a.businessId,a.branchId]);
  expect(events.rows).toEqual([{event_type:"MARKETPLACE_PICKUP_REQUESTED",payload:{revision:1},published_at:null},{event_type:"MARKETPLACE_PICKUP_ACKNOWLEDGED",payload:{revision:2},published_at:null},{event_type:"MARKETPLACE_PICKUP_CANCELLED",payload:{revision:3},published_at:null}]);
  expect((await app.inject({method:"GET",url:inbox+"/summary"+a.scope,headers:a.headers})).json().pendingCount).toBe(0);
  const newRequest=await submit({...payload,clientRequestId:randomUUID()});expect(newRequest.statusCode,newRequest.body).toBe(200);
  const expiring=newRequest.json().request.id;
  await pool.query("UPDATE marketplace_pickup_requests SET expires_at=now()-interval '1 second' WHERE id=$1",[expiring]);
  expect((await app.inject({method:"GET",url:buyerPath+"/"+expiring,headers:customer})).json().request.state).toBe("EXPIRED");
  expect((await app.inject({method:"POST",url:buyerPath+"/"+expiring+"/cancel",headers:customer,payload:{expectedRevision:1}})).statusCode).toBe(409);
  const sales=await pool.query("SELECT count(*)::int AS count FROM sales WHERE business_id=$1",[a.businessId]);
  expect(sales.rows[0].count).toBe(0);
 },30000);
});

describe("tracked stock holds",()=>{
 it("serializes competing holds against available stock and preserves real POS accounting",async()=>{
  process.env.TRADEOS_MARKETPLACE_ENABLED="true";
  process.env.TRADEOS_MARKETPLACE_PICKUP_REQUESTS_ENABLED="true";
  process.env.TRADEOS_MARKETPLACE_STOCK_HOLDS_ENABLED="true";
  const a=await merchant(),one=await merchant(),two=await merchant(),reviewer=await admin("SUPER_ADMIN");
  const post=async(url:string,payload:unknown,headers=a.headers)=>{
   const r=await app.inject({method:"POST",url,headers,payload});expect(r.statusCode,r.body).toBe(201);return r.json();
  };
  const fish=(await post("/v1/catalog/items",{businessId:a.businessId,name:"Synthetic tracked fish",kind:"PRODUCT",trackStock:true,stockUnitCode:"portion",units:[
   {code:"portion",label:"Portion",canPurchase:true,canStock:true,canSell:true,defaultSalePriceMinor:1000},
   {code:"large",label:"Large",canSell:true,defaultSalePriceMinor:2000}],
   conversions:[{fromUnitCode:"large",toUnitCode:"portion",factor:2}]})).item.id;
  const supplierId=(await post("/v1/suppliers",{businessId:a.businessId,name:"Synthetic supplier"})).supplier.id;
  const sync=async(mutationType:string,payload:unknown)=>{
   const r=await app.inject({method:"POST",url:"/v1/sync",headers:a.headers,payload:{mutations:[{clientId:a.deviceKey,clientMutationId:randomUUID(),businessId:a.businessId,branchId:a.branchId,mutationType,occurredAt:new Date().toISOString(),payload}]}});
   expect(r.statusCode,r.body).toBe(200);return r.json().mutationResults[0];
  };
  expect(await sync("PURCHASE_RECEIVE_CREATE",{supplierId,settlementMethod:"SUPPLIER_CREDIT",lines:[{itemId:fish,purchaseUnitCode:"portion",quantity:10,unitCostMinor:500}]})).toMatchObject({status:"APPLIED"});
  const draft=await app.inject({method:"PUT",url:"/v1/marketplace/merchant/storefront"+a.scope,headers:a.headers,payload:{expectedRevision:0,name:"Synthetic stock vendor",category:"FOOD",locality:"QA Community",pickup:true,delivery:false,visit:false,units:[{itemId:fish,unitCode:"large"},{itemId:fish,unitCode:"portion"},{itemId:a.itemId,unitCode:"plate"}],submitForReview:true}});
  expect(draft.statusCode,draft.body).toBe(200);const sid=draft.json().storefront.id;
  const approved=await app.inject({method:"POST",url:"/api/admin/marketplace/storefronts/"+sid+"/review",headers:reviewer,payload:{expectedRevision:1,decision:"APPROVED",reason:"Synthetic storefront reviewed"}});
  expect(approved.statusCode,approved.body).toBe(200);
  const menu=(await app.inject({method:"GET",url:"/v1/marketplace/storefronts/"+sid})).json().units;
  const fishUnit=menu.find((u:{name:string;unitLabel:string})=>u.name==="Synthetic tracked fish"&&u.unitLabel==="Large").id,smallUnit=menu.find((u:{name:string;unitLabel:string})=>u.name==="Synthetic tracked fish"&&u.unitLabel==="Portion").id,foodUnit=menu.find((u:{name:string})=>u.name==="Waakye").id;
  const buyerPath="/v1/marketplace/pickup-requests",inbox="/v1/marketplace/merchant/pickup-requests";
  // Independent carts see the same five sale units; only one can reserve three.
  expect(menu.find((u:{id:string})=>u.id===fishUnit).availableQuantity).toBe(5);
  expect(menu.find((u:{id:string})=>u.id===foodUnit).availableQuantity).toBeNull();
  const request=(headers:typeof a.headers,unitId:string,quantity:number,expectedPriceMinor=2000,key=randomUUID())=>app.inject({method:"POST",url:buyerPath,headers,payload:{storefrontId:sid,clientRequestId:key,currencyCode:"GHS",lines:[{unitId,quantity,expectedPriceMinor}]}});
  const unverified=await request(one.headers,foodUnit,1,1000);
  expect(unverified.statusCode,unverified.body).toBe(409);
  expect(unverified.json().stockChanges).toEqual([{unitId:foodUnit,availableQuantity:0,reason:"UNVERIFIED"}]);
  const stalePriceKey=randomUUID();
  const stalePrice=await request(one.headers,fishUnit,1,1999,stalePriceKey);
  expect(stalePrice.statusCode,stalePrice.body).toBe(409);expect(stalePrice.json().error).toBe("MARKETPLACE_LISTING_CHANGED");
  expect((await pool.query("SELECT count(*)::int AS n FROM marketplace_pickup_requests WHERE client_request_id=$1",[stalePriceKey])).rows[0].n).toBe(0);
  expect((await pool.query("SELECT count(*)::int AS n FROM marketplace_stock_holds WHERE business_id=$1",[a.businessId])).rows[0].n).toBe(0);
  const over=await request(one.headers,fishUnit,6);
  expect(over.statusCode,over.body).toBe(409);
  expect(over.json().stockChanges).toEqual([{unitId:fishUnit,availableQuantity:5,reason:"INSUFFICIENT_STOCK"}]);
  const mixed=await app.inject({method:"POST",url:buyerPath,headers:one.headers,payload:{storefrontId:sid,clientRequestId:randomUUID(),currencyCode:"GHS",lines:[{unitId:fishUnit,quantity:4,expectedPriceMinor:2000},{unitId:smallUnit,quantity:3,expectedPriceMinor:1000}]}});
  expect(mixed.statusCode,mixed.body).toBe(409);expect(mixed.json().stockChanges.length).toBe(1);
  expect((await pool.query("SELECT count(*)::int AS n FROM marketplace_pickup_requests WHERE business_id=$1",[a.businessId])).rows[0].n).toBe(0);
  const key1=randomUUID(),key2=randomUUID();
  const results=await Promise.all([request(one.headers,fishUnit,3,2000,key1),request(two.headers,fishUnit,3,2000,key2)]);
  expect(results.map(x=>x.statusCode).sort()).toEqual([200,409]);
  const firstWon=results[0]!.statusCode===200;
  const winner={id:results[firstWon?0:1]!.json().request.id,headers:firstWon?one.headers:two.headers,key:firstWon?key1:key2};
  const loser={headers:firstWon?two.headers:one.headers,key:firstWon?key2:key1};
  expect(results[firstWon?0:1]!.json().request).toMatchObject({id:winner.id,state:"REQUESTED",revision:1,stockReserved:true,paymentEnabled:false,finalTotalConfirmed:false});
  expect(results[firstWon?1:0]!.json().stockChanges).toEqual([{unitId:fishUnit,availableQuantity:2,reason:"INSUFFICIENT_STOCK"}]);
  expect((await request(winner.headers,fishUnit,3,2000,winner.key)).json().replayed).toBe(true);
  const recoverPath=buyerPath+"/by-client-request/"+winner.key;
  const recovery=await app.inject({method:"GET",url:recoverPath,headers:winner.headers});
  expect(recovery.statusCode,recovery.body).toBe(200);expect(recovery.json().request.id).toBe(winner.id);
  const foreignRecovery=await app.inject({method:"GET",url:recoverPath,headers:loser.headers});expect(foreignRecovery.statusCode).toBe(200);expect(foreignRecovery.json()).toEqual({request:null});
  const absentRecovery=await app.inject({method:"GET",url:buyerPath+"/by-client-request/"+randomUUID(),headers:winner.headers});expect(absentRecovery.json()).toEqual({request:null});
  const unauthenticatedRecovery=await app.inject({method:"GET",url:recoverPath});expect(unauthenticatedRecovery.statusCode).toBe(401);
  const alteredReplay=await request(winner.headers,fishUnit,3,1999,winner.key);
  expect(alteredReplay.statusCode).toBe(409);expect(alteredReplay.json().error).toBe("PICKUP_REQUEST_CONFLICT");
  const publicNow=async()=>((await app.inject({method:"GET",url:"/v1/marketplace/storefronts/"+sid})).json().units.find((u:{id:string})=>u.id===fishUnit).availableQuantity);
  expect(await publicNow()).toBe(2);
  expect((await pool.query("SELECT count(*)::int AS n FROM marketplace_pickup_requests WHERE business_id=$1",[a.businessId])).rows[0].n).toBe(1);
  const held=async()=>Number((await pool.query("SELECT marketplace_active_stock_holds($1,$2,$3,'portion') AS qty",[a.businessId,a.branchId,fish])).rows[0].qty);
  expect(await held()).toBe(6);
  const stock=await app.inject({method:"GET",url:"/v1/inventory"+a.scope,headers:a.headers});
  expect(stock.statusCode,stock.body).toBe(200);
  expect(stock.json().items.find((x:{id:string})=>x.id===fish)).toMatchObject({available:10,reservedForPickup:6,sellableAvailable:4,inventoryValueMinor:5000});
  const detail=await app.inject({method:"GET",url:"/v1/inventory/"+fish+a.scope,headers:a.headers});
  expect(detail.statusCode,detail.body).toBe(200);expect(detail.json().item).toMatchObject({available:10,reservedForPickup:6,sellableAvailable:4});
  const sale=(quantity:number)=>sync("SALE_CREATE",{currencyCode:"GHS",paymentMethod:"CASH",lines:[{itemId:fish,saleUnitCode:"large",quantity,expectedUnitPriceMinor:2000}]});
  expect(await sale(3)).toMatchObject({status:"REJECTED",errorCode:"INSUFFICIENT_STOCK"});
  expect(await sale(1)).toMatchObject({status:"APPLIED"});
  // The loser had two available on screen; a walk-in bought one.
  expect(await publicNow()).toBe(1);
  const stale=await request(loser.headers,fishUnit,2,2000,loser.key);
  expect(stale.statusCode,stale.body).toBe(409);
  expect(stale.json().stockChanges).toEqual([{unitId:fishUnit,availableQuantity:1,reason:"INSUFFICIENT_STOCK"}]);
  expect(await sale(1)).toMatchObject({status:"APPLIED"});
  expect(await publicNow()).toBe(0);
  const soldOut=await request(loser.headers,fishUnit,1,2000,loser.key);
  expect(soldOut.statusCode,soldOut.body).toBe(409);
  expect(soldOut.json().stockChanges).toEqual([{unitId:fishUnit,availableQuantity:0,reason:"INSUFFICIENT_STOCK"}]);
  // Journal-level protection also catches legacy writers and stock adjustments.
  await expect(pool.query("INSERT INTO inventory_movements(business_id,branch_id,item_id,stock_unit_code,quantity_delta,location_type,reason,reference_type,reference_id,idempotency_key,occurred_at) VALUES($1,$2,$3,'portion',-1,'AVAILABLE','ADJUSTMENT','TEST',$4,$5,now())",[a.businessId,a.branchId,fish,randomUUID(),randomUUID()])).rejects.toMatchObject({code:"23514",constraint:"marketplace_stock_hold_guard"});
  await expect(pool.query("UPDATE catalog_items SET is_active=false WHERE id=$1",[fish])).rejects.toMatchObject({code:"23514",constraint:"marketplace_stock_basis_guard"});
  const cancel=await app.inject({method:"POST",url:buyerPath+"/"+winner.id+"/cancel",headers:winner.headers,payload:{expectedRevision:1}});
  expect(cancel.statusCode,cancel.body).toBe(200);expect(cancel.json().request.stockReserved).toBe(false);expect(await held()).toBe(0);
  expect(await publicNow()).toBe(3);
  const retry=await request(loser.headers,fishUnit,3,2000,loser.key);
  expect(retry.statusCode,retry.body).toBe(200);const retryId=retry.json().request.id;
  expect(await held()).toBe(6);
  await pool.query("UPDATE marketplace_pickup_requests SET stock_hold_expires_at=now()-interval '1 second' WHERE id=$1",[retryId]);
  expect(await held()).toBe(0);
  expect((await app.inject({method:"GET",url:buyerPath+"/"+retryId,headers:loser.headers})).json().request).toMatchObject({stockReserved:false,state:"EXPIRED"});
  const collect=(oid:string,revision:number,received=6000,confirmed=true,headers=a.headers,scope=a.scope)=>app.inject({method:"POST",url:inbox+"/"+oid+"/complete-cash"+scope,headers,payload:{expectedRevision:revision,expectedTotalMinor:6000,cashReceivedMinor:received,confirmCashReceived:confirmed}});
  const newRequest=await request(loser.headers,fishUnit,3);
  expect(newRequest.statusCode,newRequest.body).toBe(200);const collectId=newRequest.json().request.id;
  const ack=await app.inject({method:"POST",url:inbox+"/"+collectId+"/decision"+a.scope,headers:a.headers,payload:{expectedRevision:1,decision:"ACKNOWLEDGED"}});
  expect(ack.statusCode,ack.body).toBe(200);
  await expect(pool.query("UPDATE marketplace_pickup_requests SET state='COMPLETED' WHERE id=$1",[collectId])).rejects.toMatchObject({code:"23514",constraint:"marketplace_pickup_completion_link_guard"});
  expect(await held()).toBe(6);
  delete process.env.TRADEOS_MARKETPLACE_CASH_COLLECTION_ENABLED;
  expect((await collect(collectId,2)).statusCode).toBe(404);
  process.env.TRADEOS_MARKETPLACE_CASH_COLLECTION_ENABLED="true";
  expect((await collect(collectId,2,6000,true,loser.headers)).statusCode).toBe(403);
  expect((await collect(collectId,2,5000)).statusCode).toBe(400);
  expect((await collect(collectId,2,6000,false)).statusCode).toBe(400);
  expect((await collect(retryId,1)).statusCode).toBe(409);
  // Inject a late failure at the completion link, AFTER the real sale and payment
  // have been written in the same transaction. The entire sale must roll back.
  await pool.query("CREATE FUNCTION qa_reject_pickup_completion() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic completion failure'; END $$");
  await pool.query("CREATE TRIGGER qa_reject_pickup_completion BEFORE INSERT ON marketplace_pickup_completions FOR EACH ROW EXECUTE FUNCTION qa_reject_pickup_completion()");
  try{expect((await collect(collectId,2)).statusCode).toBe(500);}finally{await pool.query("DROP TRIGGER qa_reject_pickup_completion ON marketplace_pickup_completions");await pool.query("DROP FUNCTION qa_reject_pickup_completion()");}
  expect(await held()).toBe(6);
  expect((await pool.query("SELECT count(*)::int AS n FROM sales WHERE business_id=$1 AND status='COMPLETED'",[a.businessId])).rows[0].n).toBe(2);
  const completed=await Promise.all([collect(collectId,2),collect(collectId,2)]);
  expect(completed.map(r=>r.statusCode)).toEqual([200,200]);
  expect(completed.map(r=>r.json().replayed).sort()).toEqual([false,true]);
  const saleId=completed[0]!.json().saleId;
  expect(completed[1]!.json().saleId).toBe(saleId);
  expect(completed[0]!.json().request).toMatchObject({state:"COMPLETED",revision:3,stockReserved:false,finalTotalConfirmed:true,collection:{method:"CASH",amountMinor:6000}});
  const buyerView=await app.inject({method:"GET",url:buyerPath+"/"+collectId,headers:loser.headers});
  expect(buyerView.body).not.toContain(saleId);expect(buyerView.json().request.state).toBe("COMPLETED");
  expect(buyerView.json().request.merchantSaleId).toBeUndefined();
  const ownerInbox=await app.inject({method:"GET",url:inbox+a.scope,headers:a.headers});
  expect(ownerInbox.statusCode,ownerInbox.body).toBe(200);
  expect(ownerInbox.json().requests.find((r:{id:string})=>r.id===collectId)).toMatchObject({merchantSaleId:saleId,state:"COMPLETED"});
  const foreignInbox=await app.inject({method:"GET",url:inbox+a.scope,headers:loser.headers});
  expect(foreignInbox.statusCode).toBe(403);expect(foreignInbox.body).not.toContain(saleId);
  const buyerList=await app.inject({method:"GET",url:buyerPath,headers:loser.headers});expect(buyerList.body).not.toContain(saleId);
  expect(await held()).toBe(0);
  expect(await publicNow()).toBe(0);
  expect((await pool.query("SELECT count(*)::int AS n FROM marketplace_pickup_completions WHERE request_id=$1 AND sale_id=$2",[collectId,saleId])).rows[0].n).toBe(1);
  await expect(pool.query("UPDATE marketplace_pickup_completions SET amount_minor=amount_minor+1 WHERE request_id=$1",[collectId])).rejects.toMatchObject({code:"23514",constraint:"marketplace_pickup_completion_immutable"});
  await expect(pool.query("DELETE FROM marketplace_pickup_completions WHERE request_id=$1",[collectId])).rejects.toMatchObject({code:"23514",constraint:"marketplace_pickup_completion_immutable"});
  await expect(pool.query("UPDATE marketplace_pickup_requests SET state='CANCELLED' WHERE id=$1",[collectId])).rejects.toMatchObject({code:"23514",constraint:"marketplace_pickup_completion_link_guard"});
  await expect(pool.query("UPDATE marketplace_pickup_requests SET subtotal_minor=subtotal_minor+1 WHERE id=$1",[collectId])).rejects.toMatchObject({code:"23514",constraint:"marketplace_pickup_completion_link_guard"});
  const totals=(await pool.query(`SELECT
   (SELECT count(*)::int FROM sales WHERE business_id=$1 AND status='COMPLETED') AS sales,
   (SELECT count(*)::int FROM payments WHERE business_id=$1 AND status='SUCCEEDED') AS payments,
   (SELECT COALESCE(sum(line_cost_minor),0)::int FROM sale_lines WHERE business_id=$1) AS cogs,
   (SELECT quantity::int FROM inventory_valuations WHERE business_id=$1 AND branch_id=$2 AND item_id=$3 AND location_type='AVAILABLE') AS remaining`,[a.businessId,a.branchId,fish])).rows[0];
  expect(totals).toEqual({sales:3,payments:3,cogs:5000,remaining:0});
  expect((await pool.query("SELECT event_kind FROM marketplace_pickup_request_events WHERE request_id=$1 ORDER BY revision",[winner.id])).rows.map(x=>x.event_kind)).toEqual(["STATE_CHANGED","STATE_CHANGED"]);
 },30000);
});

describe("opt-in verified prepared-food ingredient reservations",()=>{
 it("shares ingredients with direct sales and other recipes, preserves the held recipe, and posts collection once",async()=>{
  const oldRecipe=process.env.TRADEOS_MARKETPLACE_RECIPE_PICKUP_ENABLED;
  try{
   process.env.TRADEOS_MARKETPLACE_ENABLED="true";process.env.TRADEOS_MARKETPLACE_PICKUP_REQUESTS_ENABLED="true";process.env.TRADEOS_MARKETPLACE_CASH_COLLECTION_ENABLED="true";
   delete process.env.TRADEOS_MARKETPLACE_RECIPE_PICKUP_ENABLED;
   const a=await merchant(),one=await merchant(),two=await merchant(),reviewer=await admin("SUPER_ADMIN");
   const post=async(url:string,payload:unknown)=>{const r=await app.inject({method:"POST",url,headers:a.headers,payload});expect(r.statusCode,r.body).toBe(201);return r.json();};
   const ingredient=(await post("/v1/catalog/items",{businessId:a.businessId,name:"Synthetic rice ingredient",kind:"PRODUCT",trackStock:true,stockUnitCode:"kg",units:[{code:"kg",label:"Kilogram",canPurchase:true,canStock:true,canSell:true,defaultSalePriceMinor:200}]})).item.id;
   const supplierId=(await post("/v1/suppliers",{businessId:a.businessId,name:"Synthetic food supplier"})).supplier.id;
   const sync=async(mutationType:string,payload:unknown)=>{
    const r=await app.inject({method:"POST",url:"/v1/sync",headers:a.headers,payload:{mutations:[{clientId:a.deviceKey,clientMutationId:randomUUID(),businessId:a.businessId,branchId:a.branchId,mutationType,occurredAt:new Date().toISOString(),payload}]}});
    expect(r.statusCode,r.body).toBe(200);return r.json().mutationResults[0];
   };
   expect(await sync("PURCHASE_RECEIVE_CREATE",{supplierId,settlementMethod:"SUPPLIER_CREDIT",lines:[{itemId:ingredient,purchaseUnitCode:"kg",quantity:10,unitCostMinor:100}]})).toMatchObject({status:"APPLIED"});
   const def=(await pool.query("INSERT INTO consumption_definitions(business_id,output_item_id,output_quantity,output_unit_code) VALUES($1,$2,1,'plate') RETURNING id",[a.businessId,a.itemId])).rows[0].id;
   const component=(await pool.query("INSERT INTO consumption_components(definition_id,component_item_id,stock_unit_code,quantity_per_output) VALUES($1,$2,'kg',2) RETURNING id",[def,ingredient])).rows[0].id;
   const def2=(await pool.query("INSERT INTO consumption_definitions(business_id,output_item_id,output_quantity,output_unit_code) VALUES($1,$2,1,'plate') RETURNING id",[a.businessId,a.privateId])).rows[0].id;
   await pool.query("INSERT INTO consumption_components(definition_id,component_item_id,stock_unit_code,quantity_per_output) VALUES($1,$2,'kg',3)",[def2,ingredient]);
   const draft=await app.inject({method:"PUT",url:"/v1/marketplace/merchant/storefront"+a.scope,headers:a.headers,payload:{expectedRevision:0,name:"Synthetic recipe shop",category:"FOOD",locality:"QA community",pickup:true,delivery:true,visit:false,units:[{itemId:a.itemId,unitCode:"plate"},{itemId:a.privateId,unitCode:"plate"},{itemId:ingredient,unitCode:"kg"}],submitForReview:true}});
   expect(draft.statusCode,draft.body).toBe(200);const sid=draft.json().storefront.id;
   expect((await app.inject({method:"POST",url:"/api/admin/marketplace/storefronts/"+sid+"/review",headers:reviewer,payload:{expectedRevision:1,decision:"APPROVED",reason:"Synthetic reviewed recipe shop"}})).statusCode).toBe(200);
   const menu=async()=>{const r=await app.inject({method:"GET",url:"/v1/marketplace/storefronts/"+sid});expect(r.statusCode,r.body).toBe(200);return r.json().units;};
   expect((await menu()).find((x:{name:string})=>x.name==="Waakye").availableQuantity).toBeNull();
   process.env.TRADEOS_MARKETPLACE_RECIPE_PICKUP_ENABLED="true";
   const products=await menu(),food=products.find((x:{name:string})=>x.name==="Waakye").id,other=products.find((x:{name:string})=>x.name==="Private unlisted item").id,direct=products.find((x:{name:string})=>x.name==="Synthetic rice ingredient").id;
   const capacity=async(id:string)=>(await menu()).find((x:{id:string})=>x.id===id).availableQuantity;
   expect(await capacity(food)).toBe(5);expect(await capacity(other)).toBe(3);expect(await capacity(direct)).toBe(10);
   // Delivery holds reserve recipe ingredients in precisely the same pool.
   const quoteFlags=["TRADEOS_MARKETPLACE_DELIVERY_QUOTES_ENABLED","TRADEOS_MARKETPLACE_DELIVERY_ORDER_REQUESTS_ENABLED"] as const,quoteBefore=quoteFlags.map(k=>process.env[k]);
   try{
    for(const k of quoteFlags)process.env[k]="true";
    const qr=await app.inject({method:"POST",url:"/v1/marketplace/delivery-quotes",headers:one.headers,payload:{storefrontId:sid,clientRequestId:randomUUID(),currencyCode:"GHS",destinationLocality:"Madina",shareLocalityConsent:true,lines:[{unitId:food,quantity:3,expectedPriceMinor:1000}]}});
    expect(qr.statusCode,qr.body).toBe(200);const q=qr.json().quote;
    const priced=await app.inject({method:"POST",url:"/v1/marketplace/merchant/delivery-quotes/"+q.id+"/decision"+a.scope,headers:a.headers,payload:{expectedRevision:1,decision:"QUOTED",deliveryMinor:500}});
    expect(priced.statusCode,priced.body).toBe(200);
    const heldOrder=await app.inject({method:"POST",url:"/v1/marketplace/delivery-order-requests",headers:one.headers,payload:{quoteId:q.id,expectedQuoteRevision:2,clientRequestId:randomUUID(),currencyCode:"GHS",expectedEstimateMinor:3500,confirmEstimateAndTemporaryHold:true}});
    expect(heldOrder.statusCode,heldOrder.body).toBe(200);const delivery=heldOrder.json().order;
    expect(delivery.stockReserved).toBe(true);expect(await capacity(food)).toBe(2);expect(await capacity(other)).toBe(1);expect(await capacity(direct)).toBe(4);
    await expect(pool.query("UPDATE consumption_components SET quantity_per_output=4 WHERE definition_id=$1",[def])).rejects.toMatchObject({code:"23514",constraint:"marketplace_recipe_basis_guard"});
    await expect(pool.query("UPDATE consumption_definitions SET output_quantity=2 WHERE id=$1",[def])).rejects.toMatchObject({code:"23514",constraint:"marketplace_recipe_basis_guard"});
    const blocked=await app.inject({method:"POST",url:"/v1/marketplace/pickup-requests",headers:two.headers,payload:{storefrontId:sid,clientRequestId:randomUUID(),currencyCode:"GHS",lines:[{unitId:other,quantity:2,expectedPriceMinor:1000}]}});
    expect(blocked.statusCode,blocked.body).toBe(409);
    const released=await app.inject({method:"POST",url:"/v1/marketplace/delivery-order-requests/"+delivery.id+"/cancel",headers:one.headers,payload:{expectedRevision:1}});
    expect(released.statusCode,released.body).toBe(200);expect(released.json().order.stockReserved).toBe(false);expect(await capacity(food)).toBe(5);expect(await capacity(other)).toBe(3);
   }finally{for(const [i,k] of quoteFlags.entries()){const value=quoteBefore[i];if(value===undefined)delete process.env[k];else process.env[k]=value;}}
   const buyerPath="/v1/marketplace/pickup-requests",inbox="/v1/marketplace/merchant/pickup-requests";
   const request=(headers:typeof a.headers,lines:{unitId:string;quantity:number;expectedPriceMinor:number}[])=>app.inject({method:"POST",url:buyerPath,headers,payload:{storefrontId:sid,clientRequestId:randomUUID(),currencyCode:"GHS",lines}});
   const line=(unitId:string,quantity:number,expectedPriceMinor=1000)=>({unitId,quantity,expectedPriceMinor});
   const mixed=await request(one.headers,[line(food,3),line(other,2)]);expect(mixed.statusCode,mixed.body).toBe(409);
   expect((await pool.query("SELECT count(*)::int AS n FROM marketplace_stock_holds WHERE business_id=$1",[a.businessId])).rows[0].n).toBe(0);
   const race=await Promise.all([request(one.headers,[line(food,3)]),request(two.headers,[line(other,2)])]);expect(race.map(x=>x.statusCode).sort()).toEqual([200,409]);
   const firstWon=race[0]!.statusCode===200,accepted=race[firstWon?0:1]!.json().request,loser=firstWon?two:one;
   expect(await capacity(food)).toBe(2);expect(await capacity(other)).toBe(1);expect(await capacity(direct)).toBe(4);
   const held=async()=>Number((await pool.query("SELECT marketplace_active_stock_holds($1,$2,$3,'kg') AS qty",[a.businessId,a.branchId,ingredient])).rows[0].qty);
   expect(await held()).toBe(6);
   const heldDefinition=firstWon?def:def2;
   await expect(pool.query("UPDATE consumption_definitions SET output_quantity=2 WHERE id=$1",[heldDefinition])).rejects.toMatchObject({code:"23514",constraint:"marketplace_recipe_basis_guard"});
   await expect(pool.query("UPDATE consumption_components SET quantity_per_output=4 WHERE definition_id=$1",[heldDefinition])).rejects.toMatchObject({code:"23514",constraint:"marketplace_recipe_basis_guard"});
   const walkin=async(quantity:number)=>sync("SALE_CREATE",{currencyCode:"GHS",paymentMethod:"CASH",lines:[{itemId:ingredient,saleUnitCode:"kg",quantity,expectedUnitPriceMinor:200}]});
   expect(await walkin(5)).toMatchObject({status:"REJECTED",errorCode:"INSUFFICIENT_STOCK"});
   expect(await walkin(4)).toMatchObject({status:"APPLIED"});
   expect(await capacity(food)).toBe(0);expect(await capacity(other)).toBe(0);
   expect((await request(loser.headers,[line(food,1)])).statusCode).toBe(409);
   const ack=await app.inject({method:"POST",url:inbox+"/"+accepted.id+"/decision"+a.scope,headers:a.headers,payload:{expectedRevision:1,decision:"ACKNOWLEDGED"}});expect(ack.statusCode,ack.body).toBe(200);
   const complete=()=>app.inject({method:"POST",url:inbox+"/"+accepted.id+"/complete-cash"+a.scope,headers:a.headers,payload:{expectedRevision:2,expectedTotalMinor:accepted.subtotalMinor,cashReceivedMinor:accepted.subtotalMinor,confirmCashReceived:true}});
   const results=await Promise.all([complete(),complete()]);expect(results.map(x=>x.statusCode)).toEqual([200,200]);expect(results.map(x=>x.json().replayed).sort()).toEqual([false,true]);
   expect(await held()).toBe(0);expect(await capacity(direct)).toBe(0);
   expect((await pool.query("SELECT count(*)::int AS n FROM marketplace_pickup_completions WHERE request_id=$1",[accepted.id])).rows[0].n).toBe(1);
   expect((await pool.query("SELECT COALESCE(sum(line_cost_minor),0)::int AS cost FROM sale_lines WHERE business_id=$1",[a.businessId])).rows[0].cost).toBe(1000);
   // The original held output is now terminal: subsequent recipe edits are permitted.
   await pool.query("UPDATE consumption_components SET quantity_per_output=4 WHERE id=$1",[component]);
  }finally{if(oldRecipe===undefined)delete process.env.TRADEOS_MARKETPLACE_RECIPE_PICKUP_ENABLED;else process.env.TRADEOS_MARKETPLACE_RECIPE_PICKUP_ENABLED=oldRecipe;}
 },30000);
});


describe("delivery quote enquiries remain separate from orders",()=>{
 it("gates locality sharing, current stock, buyer/owner access and revision-safe manual delivery pricing",async()=>{
  const before=process.env.TRADEOS_MARKETPLACE_DELIVERY_QUOTES_ENABLED;
  try{
   process.env.TRADEOS_MARKETPLACE_ENABLED="true";delete process.env.TRADEOS_MARKETPLACE_DELIVERY_QUOTES_ENABLED;
   const buyerPath="/v1/marketplace/delivery-quotes",inbox="/v1/marketplace/merchant/delivery-quotes";
   const buyer=async()=>{
    const tag=randomUUID(),r=await app.inject({method:"POST",url:"/v1/auth/register",payload:{displayName:"Synthetic delivery buyer",email:tag+"@tradeos.test",password,platform:"WEB",deviceKey:tag,appVersion:"test"}});
    expect(r.statusCode,r.body).toBe(201);return {authorization:"Bearer "+r.json().session.accessToken};
   };
   const customer=await buyer(),other=await buyer(),a=await merchant(),b=await merchant(),reviewer=await admin("SUPER_ADMIN");
   expect((await app.inject({method:"GET",url:buyerPath,headers:customer})).statusCode).toBe(404);
   process.env.TRADEOS_MARKETPLACE_DELIVERY_QUOTES_ENABLED="true";
   expect((await app.inject({method:"GET",url:"/v1/marketplace/delivery-quote-capabilities"})).json()).toEqual({deliveryQuotesEnabled:true,orderingEnabled:false,dispatchEnabled:false,paymentEnabled:false});
   const tracked=await app.inject({method:"POST",url:"/v1/catalog/items",headers:a.headers,payload:{businessId:a.businessId,name:"Synthetic delivery item",kind:"PRODUCT",trackStock:true,stockUnitCode:"piece",units:[{code:"piece",label:"Piece",canSell:true,canStock:true,canPurchase:true,defaultSalePriceMinor:1000}],openingStock:{branchId:a.branchId,quantity:5}}});
   expect(tracked.statusCode,tracked.body).toBe(201);
   const save=await app.inject({method:"PUT",url:"/v1/marketplace/merchant/storefront"+a.scope,headers:a.headers,payload:{expectedRevision:0,name:"Synthetic delivery shop",category:"FOOD",locality:"QA community",description:"Delivery enquiry only",pickup:false,delivery:true,visit:false,units:[{itemId:tracked.json().item.id,unitCode:"piece"}],submitForReview:true}});
   expect(save.statusCode,save.body).toBe(200);const sid=save.json().storefront.id;
   const approved=await app.inject({method:"POST",url:"/api/admin/marketplace/storefronts/"+sid+"/review",headers:reviewer,payload:{expectedRevision:1,decision:"APPROVED",reason:"Synthetic delivery storefront reviewed"}});
   expect(approved.statusCode,approved.body).toBe(200);
   const detail=await app.inject({method:"GET",url:"/v1/marketplace/storefronts/"+sid});const unitId=detail.json().units[0].id;
   const body={storefrontId:sid,clientRequestId:randomUUID(),currencyCode:"GHS",destinationLocality:"Madina",shareLocalityConsent:true,lines:[{unitId,quantity:2,expectedPriceMinor:1000}]};
   const submit=(payload:unknown=body,headers=customer)=>app.inject({method:"POST",url:buyerPath,headers,payload});
   expect((await submit(body,a.headers)).statusCode).toBe(403);
   expect((await submit({...body,shareLocalityConsent:false})).statusCode).toBe(400);
   expect((await submit({...body,destinationLocality:"0241234567"})).statusCode).toBe(400);
   expect((await submit({...body,latitude:5.6})).statusCode).toBe(400);
   expect((await submit({...body,lines:[{unitId,quantity:6,expectedPriceMinor:1000}]})).statusCode).toBe(409);
   const result=await Promise.all([submit(),submit()]);for(const r of result)expect(r.statusCode,r.body).toBe(200);
   const q=result[0]!.json().quote;expect(result[1]!.json().quote.id).toBe(q.id);
   expect(result.map(r=>r.json().replayed).sort()).toEqual([false,true]);
   expect(q).toMatchObject({state:"REQUESTED",revision:1,listedSubtotalMinor:2000,deliveryMinor:null,fulfillment:"DELIVERY_QUOTE",stockReserved:false,binding:false,paymentEnabled:false,dispatchEnabled:false});
   expect((await submit({...body,destinationLocality:"Osu"})).statusCode).toBe(409);
   const lookup=buyerPath+"/by-client-request/"+body.clientRequestId;
   expect((await app.inject({method:"GET",url:lookup,headers:customer})).json()).toMatchObject({clientRequestId:body.clientRequestId,quote:{id:q.id}});
   expect((await app.inject({method:"GET",url:lookup,headers:other})).json()).toEqual({clientRequestId:body.clientRequestId,quote:null});
   expect((await app.inject({method:"GET",url:buyerPath+"/"+q.id,headers:other})).statusCode).toBe(404);
   expect((await app.inject({method:"GET",url:inbox+a.scope,headers:b.headers})).statusCode).toBe(403);
   expect((await app.inject({method:"GET",url:inbox+a.scope,headers:a.headers})).json().quotes).toHaveLength(1);
   const decision=(payload:unknown,headers=a.headers)=>app.inject({method:"POST",url:inbox+"/"+q.id+"/decision"+a.scope,headers,payload});
   expect((await decision({expectedRevision:1,decision:"QUOTED",deliveryMinor:500},customer)).statusCode).toBe(403);
   expect((await decision({expectedRevision:1,decision:["QUOTED"],deliveryMinor:500})).statusCode).toBe(400);
   expect((await decision({expectedRevision:1,decision:"QUOTED",deliveryMinor:5.5})).statusCode).toBe(400);
   await pool.query("UPDATE catalog_item_units SET default_sale_price_minor=1100 WHERE item_id=$1",[tracked.json().item.id]);
   expect((await decision({expectedRevision:1,decision:"QUOTED",deliveryMinor:500})).statusCode).toBe(409);
   await pool.query("UPDATE catalog_item_units SET default_sale_price_minor=1000 WHERE item_id=$1",[tracked.json().item.id]);
   const quoted=await decision({expectedRevision:1,decision:"QUOTED",deliveryMinor:500});expect(quoted.statusCode,quoted.body).toBe(200);
   expect(quoted.json().quote).toMatchObject({state:"QUOTED",revision:2,deliveryMinor:500,estimatedSubtotalWithDeliveryMinor:2500,binding:false,stockReserved:false});
   expect((await decision({expectedRevision:1,decision:"QUOTED",deliveryMinor:500})).json().replayed).toBe(true);
   expect((await decision({expectedRevision:1,decision:"QUOTED",deliveryMinor:501})).statusCode).toBe(409);
   const cancel=await app.inject({method:"POST",url:buyerPath+"/"+q.id+"/cancel",headers:customer,payload:{expectedRevision:2}});expect(cancel.statusCode,cancel.body).toBe(200);expect(cancel.json().quote).toMatchObject({state:"CANCELLED",deliveryMinor:null,revision:3});
   expect((await pool.query("SELECT state FROM marketplace_delivery_quote_events WHERE request_id=$1 ORDER BY revision",[q.id])).rows.map(x=>x.state)).toEqual(["REQUESTED","QUOTED","CANCELLED"]);
   for(const table of ["marketplace_pickup_requests","marketplace_stock_holds","sales","payments","cashbook_entries"]){
    expect((await pool.query("SELECT count(*)::int AS n FROM "+table+" WHERE business_id=$1",[a.businessId])).rows[0].n).toBe(0);
   }
   expect((await app.inject({method:"GET",url:buyerPath,headers:customer})).body).not.toContain(a.businessId);
  }finally{if(before===undefined)delete process.env.TRADEOS_MARKETPLACE_DELIVERY_QUOTES_ENABLED;else process.env.TRADEOS_MARKETPLACE_DELIVERY_QUOTES_ENABLED=before;}
 },30000);
});


describe("delivery order requests share stock with pickup and POS",()=>{
 it("requires exact estimate consent, atomically competes for availability and releases holds without posting money",async()=>{
  const flags=["TRADEOS_MARKETPLACE_ENABLED","TRADEOS_MARKETPLACE_PICKUP_REQUESTS_ENABLED","TRADEOS_MARKETPLACE_DELIVERY_QUOTES_ENABLED","TRADEOS_MARKETPLACE_DELIVERY_ORDER_REQUESTS_ENABLED"] as const;
  const before=flags.map(k=>process.env[k]);
  try{
   for(const k of flags)process.env[k]="true";
   const qp="/v1/marketplace/delivery-quotes",qm="/v1/marketplace/merchant/delivery-quotes",op="/v1/marketplace/delivery-order-requests",om="/v1/marketplace/merchant/delivery-order-requests";
   const buyer=async()=>{const tag=randomUUID(),r=await app.inject({method:"POST",url:"/v1/auth/register",payload:{displayName:"Synthetic delivery buyer",email:tag+"@tradeos.test",password,platform:"WEB",deviceKey:tag,appVersion:"test"}});expect(r.statusCode,r.body).toBe(201);return {authorization:"Bearer "+r.json().session.accessToken};};
   const customer=await buyer(),other=await buyer(),third=await buyer(),a=await merchant(),b=await merchant(),reviewer=await admin("SUPER_ADMIN");
   delete process.env.TRADEOS_MARKETPLACE_DELIVERY_ORDER_REQUESTS_ENABLED;
   expect((await app.inject({method:"GET",url:op,headers:customer})).statusCode).toBe(404);
   expect((await app.inject({method:"GET",url:"/v1/marketplace/delivery-order-capabilities"})).json()).toMatchObject({deliveryOrderRequestsEnabled:false,paymentEnabled:false,dispatchEnabled:false});
   process.env.TRADEOS_MARKETPLACE_DELIVERY_ORDER_REQUESTS_ENABLED="true";
   const tracked=await app.inject({method:"POST",url:"/v1/catalog/items",headers:a.headers,payload:{businessId:a.businessId,name:"Synthetic delivery inventory",kind:"PRODUCT",trackStock:true,stockUnitCode:"piece",units:[{code:"piece",label:"Piece",canSell:true,canStock:true,canPurchase:true,defaultSalePriceMinor:1000}],openingStock:{branchId:a.branchId,quantity:5}}});
   expect(tracked.statusCode,tracked.body).toBe(201);const item=tracked.json().item.id;
   const draft=await app.inject({method:"PUT",url:"/v1/marketplace/merchant/storefront"+a.scope,headers:a.headers,payload:{expectedRevision:0,name:"Synthetic shared inventory shop",category:"FOOD",locality:"QA community",description:"Shared stock fixture",pickup:true,delivery:true,visit:false,units:[{itemId:item,unitCode:"piece"}],submitForReview:true}});
   expect(draft.statusCode,draft.body).toBe(200);const sid=draft.json().storefront.id;
   const review=await app.inject({method:"POST",url:"/api/admin/marketplace/storefronts/"+sid+"/review",headers:reviewer,payload:{expectedRevision:1,decision:"APPROVED",reason:"Synthetic stock fixture reviewed"}});
   expect(review.statusCode,review.body).toBe(200);
   const detail=async()=>(await app.inject({method:"GET",url:"/v1/marketplace/storefronts/"+sid})).json(),unitId=(await detail()).units[0].id;
   const line={unitId,quantity:4,expectedPriceMinor:1000};
   async function estimate(headers:typeof customer){
    const req=await app.inject({method:"POST",url:qp,headers,payload:{storefrontId:sid,clientRequestId:randomUUID(),currencyCode:"GHS",destinationLocality:"Madina",shareLocalityConsent:true,lines:[line]}});
    expect(req.statusCode,req.body).toBe(200);const q=req.json().quote;
    const answer=await app.inject({method:"POST",url:qm+"/"+q.id+"/decision"+a.scope,headers:a.headers,payload:{expectedRevision:1,decision:"QUOTED",deliveryMinor:500}});
    expect(answer.statusCode,answer.body).toBe(200);
    return {quoteId:q.id,expectedQuoteRevision:2,clientRequestId:randomUUID(),currencyCode:"GHS",expectedEstimateMinor:4500,confirmEstimateAndTemporaryHold:true};
   }
   const one=await estimate(customer),two=await estimate(other);
   const submit=(payload:unknown,headers=customer)=>app.inject({method:"POST",url:op,headers,payload});
   expect((await submit({...one,confirmEstimateAndTemporaryHold:false})).statusCode).toBe(400);
   expect((await submit({...one,expectedEstimateMinor:1})).statusCode).toBe(409);
   expect((await submit(one,other)).statusCode).toBe(404);
   expect((await detail()).units[0].availableQuantity).toBe(5);
   const contested=await Promise.all([submit(one),submit(two,other)]);
   expect(contested.map(r=>r.statusCode).sort()).toEqual([200,409]);
   const winning=contested[0]!.statusCode===200?0:1,winningHeaders=winning===0?customer:other,losingHeaders=winning===0?other:customer,winningInput=winning===0?one:two,losingInput=winning===0?two:one;
   const order=contested[winning]!.json().order;
   expect(order).toMatchObject({state:"REQUESTED",quoteId:winningInput.quoteId,acceptedEstimateMinor:4500,stockReserved:true,finalTotalConfirmed:false,merchantConfirmed:false,dispatchEnabled:false,paymentEnabled:false});
   const repeated=await submit(winningInput,winningHeaders);expect(repeated.statusCode,repeated.body).toBe(200);expect(repeated.json()).toMatchObject({order:{id:order.id},replayed:true});
   expect((await submit({...winningInput,clientRequestId:randomUUID()},winningHeaders)).statusCode).toBe(409);
   const lookup=op+"/by-client-request/"+winningInput.clientRequestId;
   expect((await app.inject({method:"GET",url:lookup,headers:winningHeaders})).json()).toMatchObject({order:{id:order.id}});
   expect((await app.inject({method:"GET",url:lookup,headers:losingHeaders})).json()).toMatchObject({order:null});
   expect((await app.inject({method:"GET",url:om+a.scope,headers:b.headers})).statusCode).toBe(403);
   expect((await app.inject({method:"GET",url:om+a.scope,headers:a.headers})).json().orders).toHaveLength(1);
   expect((await detail()).units[0].availableQuantity).toBe(1);
   const held=async()=>Number((await pool.query("SELECT marketplace_active_stock_holds($1,$2,$3,'piece') AS n",[a.businessId,a.branchId,item])).rows[0].n);
   expect(await held()).toBe(4);
   const pickup=()=>app.inject({method:"POST",url:"/v1/marketplace/pickup-requests",headers:third,payload:{storefrontId:sid,clientRequestId:randomUUID(),currencyCode:"GHS",lines:[{...line,quantity:2}]}});
   expect((await pickup()).statusCode).toBe(409);
   await expect(pool.query("INSERT INTO inventory_movements(business_id,branch_id,item_id,stock_unit_code,quantity_delta,location_type,reason,reference_type,reference_id,idempotency_key,occurred_at) VALUES($1,$2,$3,'piece',-2,'AVAILABLE','ADJUSTMENT','TEST',$4,$5,now())",[a.businessId,a.branchId,item,randomUUID(),randomUUID()])).rejects.toMatchObject({code:"23514",constraint:"marketplace_stock_hold_guard"});
   await expect(pool.query("UPDATE catalog_items SET is_active=false WHERE id=$1",[item])).rejects.toMatchObject({code:"23514",constraint:"marketplace_stock_basis_guard"});
   await expect(pool.query("UPDATE marketplace_delivery_quote_lines SET quantity=1,line_total_minor=1000 WHERE request_id=$1",[winningInput.quoteId])).rejects.toMatchObject({code:"23514"});
   expect((await app.inject({method:"POST",url:qp+"/"+winningInput.quoteId+"/cancel",headers:winningHeaders,payload:{expectedRevision:2}})).statusCode).toBe(409);
   const cancel=()=>app.inject({method:"POST",url:op+"/"+order.id+"/cancel",headers:winningHeaders,payload:{expectedRevision:1}});
   expect((await app.inject({method:"POST",url:op+"/"+order.id+"/cancel",headers:losingHeaders,payload:{expectedRevision:1}})).statusCode).toBe(404);
   const cancelled=await Promise.all([cancel(),cancel()]);expect(cancelled.map(r=>r.statusCode)).toEqual([200,200]);expect(cancelled[0]!.json().order).toMatchObject({state:"CANCELLED",stockReserved:false,revision:2});
   expect(await held()).toBe(0);expect((await detail()).units[0].availableQuantity).toBe(5);
   const reservedPickup=await pickup();expect(reservedPickup.statusCode,reservedPickup.body).toBe(200);expect(await held()).toBe(2);
   expect((await submit(losingInput,losingHeaders)).statusCode).toBe(409);
   const released=await app.inject({method:"POST",url:"/v1/marketplace/pickup-requests/"+reservedPickup.json().request.id+"/cancel",headers:third,payload:{expectedRevision:1}});expect(released.statusCode,released.body).toBe(200);expect(await held()).toBe(0);
   const second=await submit(losingInput,losingHeaders);expect(second.statusCode,second.body).toBe(200);expect(await held()).toBe(4);
   const declined=await app.inject({method:"POST",url:om+"/"+second.json().order.id+"/decline"+a.scope,headers:a.headers,payload:{expectedRevision:1}});expect(declined.statusCode,declined.body).toBe(200);expect(declined.json().order).toMatchObject({state:"DECLINED",stockReserved:false});expect(await held()).toBe(0);
   expect((await pool.query("SELECT state FROM marketplace_delivery_order_events WHERE order_id=$1 ORDER BY revision",[order.id])).rows.map(r=>r.state)).toEqual(["REQUESTED","CANCELLED"]);
   for(const table of ["sales","payments","cashbook_entries"])expect((await pool.query("SELECT count(*)::int AS n FROM "+table+" WHERE business_id=$1",[a.businessId])).rows[0].n).toBe(0);
  }finally{for(const [i,k] of flags.entries()){const v=before[i];if(v===undefined)delete process.env[k];else process.env[k]=v;}}
 },30000);
});
