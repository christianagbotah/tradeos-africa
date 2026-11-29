/** Synthetic marketplace UAT dataset. Never use an application/staging/production database. */
import {randomUUID} from "node:crypto";
import {writeFile} from "node:fs/promises";
import {buildApp} from "../app.js";
import {createPool} from "../db.js";
import {hashPassword} from "../auth/security.js";

const url=new URL(process.env.DATABASE_URL??"postgresql://invalid/invalid");
if(process.env.TRADEOS_DEMO_SEED_CONFIRM!=="ISOLATED_MARKETPLACE_DEMO"||
 !["postgresql:","postgres:"].includes(url.protocol)||!["127.0.0.1","localhost"].includes(url.hostname)||
 url.pathname!=="/tradeos_marketplace_demo"||url.search||url.hash)
 throw Error("Refusing seed: use a freshly migrated local tradeos_marketplace_demo database and explicit confirmation.");
const password=process.env.TRADEOS_DEMO_PASSWORD;
if(!password||password.length<16)throw Error("Set a demo-only TRADEOS_DEMO_PASSWORD of at least 16 characters.");
const pool=createPool();
const flags=["TRADEOS_MARKETPLACE_ENABLED","TRADEOS_MARKETPLACE_PICKUP_REQUESTS_ENABLED","TRADEOS_MARKETPLACE_CASH_COLLECTION_ENABLED","TRADEOS_MARKETPLACE_RECIPE_PICKUP_ENABLED","TRADEOS_MARKETPLACE_DELIVERY_ROSTER_ENABLED"];
for(const flag of flags)process.env[flag]="true";
const app=buildApp(pool);
type Headers={authorization:string};
type Account={email:string;userId:string;headers:Headers;deviceKey:string};
type Product={name:string;price:number;stock?:number;kind?:"PRODUCT"|"PREPARED_PRODUCT"|"SERVICE";unit?:string};
type Vendor={slug:string;name:string;category:string;businessType:string;locality:string;latitude:number;longitude:number;products:Product[];pickup:boolean;delivery:boolean;visit:boolean};
const vendors:Vendor[]=[
 {slug:"waakye",name:"Demo Adom Waakye",category:"FOOD",businessType:"FOOD",locality:"Madina",latitude:5.668,longitude:-0.170,products:[{name:"Waakye regular",price:1000,kind:"PREPARED_PRODUCT",unit:"plate"},{name:"Waakye large",price:2000,kind:"PREPARED_PRODUCT",unit:"plate"},{name:"Fried fish",price:1500,stock:24,unit:"piece"},{name:"Boiled egg",price:300,stock:40,unit:"piece"},{name:"Fried plantain",price:500,stock:30,unit:"portion"}],pickup:true,delivery:true,visit:true},
 {slug:"gobe",name:"Demo Nhyira Gobɛ & Beans",category:"FOOD",businessType:"FOOD",locality:"Adenta",latitude:5.704,longitude:-0.168,products:[{name:"Beans regular",price:1000,stock:30,unit:"portion"},{name:"Beans large",price:2000,stock:15,unit:"portion"},{name:"Gari",price:200,stock:50,unit:"portion"},{name:"Fried plantain",price:500,stock:30,unit:"portion"}],pickup:true,delivery:true,visit:true},
 {slug:"groceries",name:"Demo Fresh Basket Groceries",category:"GROCERIES",businessType:"DISTRIBUTION",locality:"East Legon",latitude:5.638,longitude:-0.164,products:[{name:"Rice 5kg bag",price:7200,stock:20,unit:"bag"},{name:"Milk 1L",price:1900,stock:12,unit:"bottle"},{name:"Bread loaf",price:1500,stock:10,unit:"loaf"},{name:"Cooking oil 1L",price:3200,stock:0,unit:"bottle"},{name:"Egg tray",price:6500,stock:2,unit:"tray"}],pickup:true,delivery:true,visit:true},
 {slug:"hardware",name:"Demo BuildRight Hardware",category:"HARDWARE",businessType:"RETAIL_HARDWARE",locality:"Ashaiman",latitude:5.691,longitude:-0.033,products:[{name:"Cement 50kg",price:12000,stock:80,unit:"bag"},{name:"Iron rod 12mm",price:9800,stock:30,unit:"piece"},{name:"Nails 2 inch",price:1800,stock:25,unit:"pack"},{name:"Sandpaper",price:700,stock:35,unit:"sheet"}],pickup:true,delivery:true,visit:true},
 {slug:"electronics",name:"Demo Volt & Connect",category:"ELECTRONICS",businessType:"RETAIL_HARDWARE",locality:"Osu",latitude:5.560,longitude:-0.181,products:[{name:"USB-C charger",price:8500,stock:12,unit:"piece"},{name:"Extension board",price:11500,stock:8,unit:"piece"},{name:"LED bulb",price:2500,stock:20,unit:"piece"}],pickup:true,delivery:true,visit:true},
 {slug:"wash",name:"Demo Sparkle Washing Bay",category:"CAR_WASH",businessType:"WASHING_BAY",locality:"Spintex",latitude:5.630,longitude:-0.108,products:[{name:"Saloon car basic wash",price:3000,kind:"SERVICE",unit:"service"},{name:"SUV thorough wash",price:7000,kind:"SERVICE",unit:"service"},{name:"Interior vacuum",price:2500,kind:"SERVICE",unit:"service"}],pickup:false,delivery:false,visit:true},
 {slug:"laundry",name:"Demo CleanFold Laundry",category:"LAUNDRY",businessType:"SERVICES",locality:"Dansoman",latitude:5.541,longitude:-0.251,products:[{name:"Wash and fold",price:1500,kind:"SERVICE",unit:"kg"},{name:"Shirt ironing",price:500,kind:"SERVICE",unit:"piece"},{name:"Duvet cleaning",price:6500,kind:"SERVICE",unit:"piece"}],pickup:false,delivery:true,visit:true},
 {slug:"salon",name:"Demo Crown Barber & Salon",category:"SALON",businessType:"SALON_BARBER",locality:"Achimota",latitude:5.618,longitude:-0.224,products:[{name:"Adult haircut",price:3000,kind:"SERVICE",unit:"service"},{name:"Children haircut",price:2000,kind:"SERVICE",unit:"service"},{name:"Braiding consultation",price:1000,kind:"SERVICE",unit:"service"}],pickup:false,delivery:false,visit:true}
];
const report:{dataset:string;vendors:unknown[];buyers:string[];deliveryStaff:unknown[];orders:unknown[];limitations:string[]}={dataset:"SYNTHETIC — ISOLATED QA ONLY",vendors:[],buyers:[],deliveryStaff:[],orders:[],limitations:["Delivery roster and expiring duty status are implemented; dispatch and booking workflows are not implemented. Service menus are discovery-only.","No real customer, telephone, payment provider, settlement or messaging integration. Locations are illustrative locality centers.","Active pickup reservations expire after the normal 30-minute window. Recreate the isolated database for a fresh seed."]};
async function call(method:"GET"|"POST"|"PUT",url:string,payload:unknown,headers:Headers|{cookie:string}|undefined,status:number){
 const res=await app.inject({method,url,...(payload===undefined?{}:{payload:payload as object}),...(headers?{headers}:{})});
 if(res.statusCode!==status){let code="UNKNOWN";try{code=res.json().error??code;}catch{}throw Error(method+" "+url.split("?")[0]+" expected "+status+", got "+res.statusCode+" ("+code+")");}
 return res.json();
}
async function register(slug:string,name:string):Promise<Account>{
 const email=slug+"@marketplace-demo.test",deviceKey="seed-"+slug;
 const response=await call("POST","/v1/auth/register",{displayName:name,email,password,platform:"WEB",deviceKey,appVersion:"demo-seed"},undefined,201);
 return {email,userId:response.user.id,headers:{authorization:"Bearer "+response.session.accessToken},deviceKey};
}
async function onboard(account:Account,name:string,businessType:string){
 const r=await call("POST","/v1/onboarding/business",{name,businessType,branchName:"Demo main branch"},account.headers,201);
 return {businessId:r.business.id as string,branchId:r.branch.id as string,scope:"?businessId="+r.business.id+"&branchId="+r.branch.id};
}
async function addProduct(owner:Account,businessId:string,p:Product){
 const kind=p.kind??"PRODUCT",unit=p.unit??"piece",trackStock=kind==="PRODUCT";
 const r=await call("POST","/v1/catalog/items",{businessId,name:p.name,kind,trackStock,...(trackStock?{stockUnitCode:unit}:{}),units:[{code:unit,label:unit,canSell:true,canStock:trackStock,canPurchase:trackStock,defaultSalePriceMinor:p.price}]},owner.headers,201);
 return {itemId:r.item.id as string,unitCode:unit};
}
async function run(){
 const connection=await pool.query("SELECT current_database() AS db");
 if(connection.rows[0]?.db!=="tradeos_marketplace_demo")throw Error("Unexpected database");
 const existing=await pool.query("SELECT (SELECT count(*) FROM marketplace_storefronts)::int AS stores,(SELECT count(*) FROM businesses WHERE id<>'70000000-0000-4000-8000-000000000001')::int AS other,(SELECT count(*) FROM app_users WHERE email NOT LIKE 'demo.%@tradeos.africa' OR email IS NULL)::int AS users,(SELECT count(*) FROM platform_users)::int AS admins");
 if(Object.values(existing.rows[0]).some(n=>n!==0))throw Error("Demo seed requires a fresh database. No reset, delete or overwrite attempted.");
 await app.ready();
 const adminEmail="reviewer@marketplace-demo.test";
 await pool.query("INSERT INTO platform_users(email,display_name,role,is_active,password_hash) VALUES($1,'Demo reviewer','SUPER_ADMIN',true,$2)",[adminEmail,await hashPassword(password!)]);
 const login=await app.inject({method:"POST",url:"/api/admin/session/login",payload:{identifier:adminEmail,password,platform:"WEB",deviceKey:"demo-reviewer"}});
 if(login.statusCode!==200)throw Error("Demo reviewer login failed");
 const raw=login.headers["set-cookie"],reviewer={cookie:(Array.isArray(raw)?raw[0]:raw)!.split(";")[0]!};
 const buyers:Account[]=[];
 for(const [slug,name] of [["ama","Demo Ama Mensah"],["kojo","Demo Kojo Asare"],["esi","Demo Esi Owusu"],["kwame","Demo Kwame Boateng"],["abena","Demo Abena Ofori"],["yaw","Demo Yaw Addo"]] as const){
  const a=await register("buyer."+slug,name);buyers.push(a);report.buyers.push(a.email);
 }
 const stores=new Map<string,{owner:Account;scope:string;sid:string;units:{id:string;name:string;priceMinor:number;availableQuantity:number|null}[]}>();
 for(const v of vendors){
  const owner=await register("vendor."+v.slug,v.name+" owner"),b=await onboard(owner,v.name,v.businessType);
  const supplier=await call("POST","/v1/suppliers",{businessId:b.businessId,name:"Demo "+v.slug+" supplier"},owner.headers,201);
  const listings:{itemId:string;unitCode:string}[]=[],receipts:{itemId:string;purchaseUnitCode:string;quantity:number;unitCostMinor:number}[]=[];
  const recipeOutputs:{itemId:string;unitCode:string}[]=[];
  for(const p of v.products){
   const item=await addProduct(owner,b.businessId,p);listings.push(item);
   if(p.stock)receipts.push({itemId:item.itemId,purchaseUnitCode:item.unitCode,quantity:p.stock,unitCostMinor:Math.max(1,Math.floor(p.price*0.6))});
   if(p.kind==="PREPARED_PRODUCT")recipeOutputs.push(item);
  }
  if(recipeOutputs.length){
   const rice=await addProduct(owner,b.businessId,{name:"Demo private rice-and-beans base",price:500,unit:"kg",stock:12});
   receipts.push({itemId:rice.itemId,purchaseUnitCode:"kg",quantity:12,unitCostMinor:500});
   for(const [i,output] of recipeOutputs.entries()){
    const d=(await pool.query("INSERT INTO consumption_definitions(business_id,output_item_id,output_quantity,output_unit_code) VALUES($1,$2,1,$3) RETURNING id",[b.businessId,output.itemId,output.unitCode])).rows[0].id;
    await pool.query("INSERT INTO consumption_components(definition_id,component_item_id,stock_unit_code,quantity_per_output) VALUES($1,$2,'kg',$3)",[d,rice.itemId,i===0?0.4:0.8]);
   }
  }
  if(receipts.length){
   const r=await call("POST","/v1/sync",{mutations:[{clientId:owner.deviceKey,clientMutationId:randomUUID(),businessId:b.businessId,branchId:b.branchId,mutationType:"PURCHASE_RECEIVE_CREATE",occurredAt:new Date().toISOString(),payload:{supplierId:supplier.supplier.id,settlementMethod:"SUPPLIER_CREDIT",lines:receipts}}]},owner.headers,200);
   if(r.mutationResults[0]?.status!=="APPLIED")throw Error("Demo inventory receipt rejected: "+v.slug+" "+r.mutationResults[0]?.errorCode);
  }
  for(const customer of buyers.slice(0,3))await call("POST","/v1/customers",{businessId:b.businessId,name:"Demo customer "+customer.email.split("@")[0],email:customer.email},owner.headers,201);
  const draft=await call("PUT","/v1/marketplace/merchant/storefront"+b.scope,{expectedRevision:0,name:v.name,category:v.category,locality:v.locality,description:"Synthetic demonstration listing; not a real business.",pickup:v.pickup,delivery:v.delivery,visit:v.visit,units:listings,submitForReview:true,location:{latitude:v.latitude,longitude:v.longitude,publicLocationConsent:true}},owner.headers,200);
  const sid=draft.storefront.id;
  await call("POST","/api/admin/marketplace/storefronts/"+sid+"/review",{expectedRevision:1,decision:"APPROVED",reason:"Synthetic demo fixture only"},reviewer,200);
  const detail=await call("GET","/v1/marketplace/storefronts/"+sid,undefined,undefined,200);
  stores.set(v.slug,{owner,scope:b.scope,sid,units:detail.units});
  report.vendors.push({name:v.name,email:owner.email,locality:v.locality,category:v.category,units:detail.units.map((u:{name:string;priceMinor:number;availableQuantity:number|null})=>({name:u.name,priceMinor:u.priceMinor,availableQuantity:u.availableQuantity}))});
 }
 const courier=await register("courier.owner","Demo Accra Courier coordinator"),cb=await onboard(courier,"Demo Accra Courier","SERVICES");
 for(const [slug,name,vehicle] of [["kofi","Demo Kofi Rider","MOTORBIKE"],["akua","Demo Akua Delivery","MOTORBIKE"],["samuel","Demo Samuel Van","VAN"],["yeboah","Demo Yeboah Tricycle","TRICYCLE"]] as const){
  const rider=await register("rider."+slug,name);
  const staff=await call("POST","/v1/staff",{businessId:cb.businessId,displayName:name,email:rider.email,role:"STAFF"},courier.headers,201);
  const invitation=await call("POST","/v1/staff/"+staff.staff.id+"/invitations",{businessId:cb.businessId},courier.headers,201);
  await call("POST","/v1/staff/invitations/accept",{acceptanceToken:invitation.acceptanceToken},rider.headers,200);
  const me=await call("GET","/v1/me",undefined,rider.headers,200);
  if(!me.memberships.some((m:{businessId:string;role:string})=>m.businessId===cb.businessId&&m.role==="STAFF"))throw Error("Rider membership not verified");
  const roster="/v1/marketplace/delivery";
  const created=await call("PUT",roster+"/roster/"+staff.staff.id+cb.scope,{expectedRevision:0,vehicleType:vehicle,serviceArea:"Greater Accra",enabled:true},courier.headers,200);
  const availability=slug==="kofi"||slug==="akua"?"AVAILABLE":slug==="samuel"?"UNAVAILABLE":"OFF_DUTY";
  const duty=await call("POST",roster+"/me/availability"+cb.scope,{expectedRevision:created.rider.revision,availability},rider.headers,200);
  if(duty.rider.availability!==availability)throw Error("Seeded rider duty status not verified");
  report.deliveryStaff.push({name,email:rider.email,vehicle,role:"STAFF",availability,dispatchEnabled:false});
 }
 const roster=await call("GET","/v1/marketplace/delivery/roster"+cb.scope,undefined,courier.headers,200);
 if(roster.riders.length!==4||roster.riders.filter((r:{availability:string})=>r.availability==="AVAILABLE").length!==2)throw Error("Expected four seeded rider profiles and two available riders");
 const path="/v1/marketplace/pickup-requests",inbox="/v1/marketplace/merchant/pickup-requests";
 for(const [index,slug,unitName,quantity,state] of [[0,"waakye","Waakye regular",2,"REQUESTED"],[1,"groceries","Egg tray",2,"ACKNOWLEDGED"],[2,"hardware","Cement 50kg",3,"COMPLETED"],[3,"gobe","Beans regular",1,"DECLINED"],[4,"electronics","LED bulb",2,"CANCELLED"],[5,"waakye","Waakye large",1,"COMPLETED"]] as const){
  const store=stores.get(slug)!,buyer=buyers[index]!,unit=store.units.find(u=>u.name===unitName)!;
  const result=await call("POST",path,{storefrontId:store.sid,clientRequestId:randomUUID(),currencyCode:"GHS",lines:[{unitId:unit.id,quantity,expectedPriceMinor:unit.priceMinor}]},buyer.headers,200);
  let request=result.request;
  if(state==="CANCELLED")request=(await call("POST",path+"/"+request.id+"/cancel",{expectedRevision:1},buyer.headers,200)).request;
  if(state==="ACKNOWLEDGED"||state==="COMPLETED"||state==="DECLINED")request=(await call("POST",inbox+"/"+request.id+"/decision"+store.scope,{expectedRevision:1,decision:state==="DECLINED"?"DECLINED":"ACKNOWLEDGED"},store.owner.headers,200)).request;
  if(state==="COMPLETED")request=(await call("POST",inbox+"/"+request.id+"/complete-cash"+store.scope,{expectedRevision:2,expectedTotalMinor:request.subtotalMinor,cashReceivedMinor:request.subtotalMinor,confirmCashReceived:true},store.owner.headers,200)).request;
  if(request.state!==state)throw Error("Unexpected seeded pickup state");
  report.orders.push({buyer:buyer.email,vendor:slug,product:unitName,quantity,state,subtotalMinor:request.subtotalMinor});
 }
 // Verify the zero and low-stock examples and anonymous discovery.
 const grocery=stores.get("groceries")!,g=await call("GET","/v1/marketplace/storefronts/"+grocery.sid,undefined,undefined,200);
 for(const name of ["Cooking oil 1L","Egg tray"])if(g.units.find((u:{name:string})=>u.name===name)?.availableQuantity!==0)throw Error("Expected sold-out demo item: "+name);
 const near=await call("POST","/v1/marketplace/nearby",{latitude:5.668,longitude:-0.17,radiusKm:10},undefined,200);
 if(!near.storefronts.some((s:{name:string})=>s.name==="Demo Adom Waakye"))throw Error("Expected local demo storefront");
 const counts=await pool.query("SELECT (SELECT count(*)::int FROM marketplace_storefronts) AS storefronts,(SELECT count(*)::int FROM marketplace_pickup_requests) AS pickups,(SELECT count(*)::int FROM marketplace_pickup_completions) AS collections,(SELECT count(*)::int FROM customers WHERE email LIKE '%@marketplace-demo.test') AS customers");
 const totals=counts.rows[0];
 if(totals.storefronts!==8||totals.pickups!==6||totals.collections!==2||totals.customers!==24)throw Error("Unexpected demo totals");
 const result={...report,courierCoordinator:courier.email,totals};
 const output=process.env.TRADEOS_DEMO_REPORT_PATH;
 if(output)await writeFile(output,JSON.stringify(result,null,2)+"\n",{flag:"wx",mode:0o600});
 console.log(JSON.stringify({status:"DEMO_SEEDED",...totals,buyers:buyers.length,deliveryStaff:report.deliveryStaff.length}));
}
try{await run();}finally{await app.close();await pool.end();}
