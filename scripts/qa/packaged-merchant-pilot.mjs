import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {execFileSync} from "node:child_process";
import {realpathSync,readFileSync} from "node:fs";
import path from "node:path";
import {pathToFileURL} from "node:url";

// Hard-coded isolated runner boundary. This is not a live UAT or deployment tool.
if(process.env.GITHUB_ACTIONS!=="true"||process.env.RUNNER_ENVIRONMENT!=="github-hosted"||
 process.env.DATABASE_URL!=="postgresql://tradeos:tradeos@127.0.0.1:5432/tradeos_ci"||
 process.env.TRADEOS_HUBTEL_POS_ENABLED!=="false"||process.env.TRADEOS_OUTBOX_INTERNAL_FEED_ENABLED!=="false")throw Error("Packaged pilot requires isolated hosted CI.");
const runtime=realpathSync(process.argv[2]??"");
const expectedRoot=realpathSync(process.env.RUNNER_TEMP+"/tradeos-rehearsal-extracted");
assert.equal(runtime,expectedRoot,"Only the isolated extracted artifact is eligible");
const manifest=JSON.parse(readFileSync(path.join(runtime,"manifest.json"),"utf8"));
assert.equal(manifest.sourceCommit,process.env.GITHUB_SHA);
assert.equal(manifest.deployable,false);
assert.equal(manifest.type,"TRADEOS_CI_RUNTIME_ARTIFACT_PILOT");
const base="http://127.0.0.1:14036";
const run=randomUUID();
const sql=(query)=>execFileSync("psql",["-X","-At","-v","ON_ERROR_STOP=1","-h","127.0.0.1","-p","5432","-U","tradeos","-d","tradeos_ci","-c",query],{env:{...process.env,PGPASSWORD:"tradeos"},encoding:"utf8"}).trim();
// Migration 0013 deliberately seeds exactly one public demo tenant.
assert.equal(sql("SELECT id FROM businesses ORDER BY id"),"70000000-0000-4000-8000-000000000001","Expected only the migration-owned demo tenant");
for(const table of ["sales","return_cases","inventory_valuations","sync_mutations","outbox_events","business_event_feed","internal_event_feed_attempts"]){
 assert.equal(sql("SELECT count(*) FROM "+table),"0","Expected fresh synthetic "+table);
}
async function request(path,{method="GET",token,body,status=200}={}){
 const response=await fetch(base+path,{method,headers:{...(token?{authorization:"Bearer "+token}:{}),...(body===undefined?{}:{"content-type":"application/json"})},body:body===undefined?undefined:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(15000)});
 assert.equal(response.status,status,method+" "+path+" expected "+status);
 return response.json();
}
async function merchant(tag){
 const device="packaged-"+tag+"-"+run;
 const registration=await request("/v1/auth/register",{method:"POST",status:201,body:{displayName:"Synthetic "+tag,email:tag+"-"+run+"@tradeos.test",password:"Pilot-"+randomUUID()+"!",platform:"WEB",deviceKey:device,appVersion:"pilot"}});
 const token=registration.session.accessToken;
 const b=await request("/v1/onboarding/business",{method:"POST",status:201,token,body:{name:"Synthetic pilot "+tag,businessType:"RETAIL_HARDWARE",branchName:"Main",currencyCode:"GHS",countryCode:"GH",timezone:"Africa/Accra"}});
 assert.match(b.business.id,/^[0-9a-f-]{36}$/i);assert.match(b.branch.id,/^[0-9a-f-]{36}$/i);
 return {token,device,businessId:b.business.id,branchId:b.branch.id};
}
const a=await merchant("merchant-a"),b=await merchant("merchant-b");
const post=(path,body)=>request(path,{method:"POST",status:201,token:a.token,body});
const item=(await post("/v1/catalog/items",{businessId:a.businessId,name:"Synthetic nails",sku:"PILOT-NAIL",kind:"PRODUCT",trackStock:true,stockUnitCode:"lb",units:[{code:"lb",label:"Pound",canStock:true,canSell:true,defaultSalePriceMinor:1000},{code:"box",label:"Box",canPurchase:true}],conversions:[{fromUnitCode:"box",toUnitCode:"lb",factor:20}]})).item.id;
const supplier=(await post("/v1/suppliers",{businessId:a.businessId,name:"Synthetic wholesaler"})).supplier.id;
const mutation=(id,mutationType,payload)=>({clientId:a.device,clientMutationId:id,businessId:a.businessId,branchId:a.branchId,mutationType,occurredAt:new Date().toISOString(),payload});
const sync=async m=>(await request("/v1/sync",{method:"POST",token:a.token,body:{mutations:[m]}})).mutationResults[0];
const purchase=mutation("pilot-purchase","PURCHASE_RECEIVE_CREATE",{supplierId:supplier,settlementMethod:"SUPPLIER_CREDIT",lines:[{itemId:item,purchaseUnitCode:"box",quantity:2,unitCostMinor:4000}]});
assert.equal((await sync(purchase)).status,"APPLIED");
const sale=mutation("pilot-sale","SALE_CREATE",{currencyCode:"GHS",paymentMethod:"CASH",lines:[{itemId:item,saleUnitCode:"lb",quantity:2.5,expectedUnitPriceMinor:1000}]});
const sold=await sync(sale);assert.equal(sold.status,"APPLIED");assert.equal(sold.result.totalMinor,2500);
assert.deepEqual((await sync(sale)).result,sold.result);
const saleId=sold.result.saleId;assert.match(saleId,/^[0-9a-f-]{36}$/i);
const lineId=sql("SELECT id FROM sale_lines WHERE sale_id='"+saleId+"'");assert.match(lineId,/^[0-9a-f-]{36}$/i);
const returned=mutation("pilot-return","RETURN_CREATE",{originalSaleId:saleId,reason:"Synthetic partial return",refundMethod:"ORIGINAL_METHOD",lines:[{saleLineId:lineId,quantity:0.5,disposition:"RESTOCK"}]});
const refund=await sync(returned);assert.equal(refund.status,"APPLIED");assert.deepEqual((await sync(returned)).result,refund.result);
assert.equal((await sync(mutation("pilot-insufficient","SALE_CREATE",{paymentMethod:"CASH",lines:[{itemId:item,saleUnitCode:"lb",quantity:1000}]}))).errorCode,"INSUFFICIENT_STOCK");
const q="?businessId="+a.businessId+"&branchId="+a.branchId;
const report=await request("/v1/reports/financial-summary"+q+"&range=today",{token:a.token});
assert.equal(report.businessId,a.businessId);assert.equal(report.branchId,a.branchId);assert.equal(report.flow.netRevenueMinor,2000);assert.equal(report.flow.netCogsMinor,400);
await request("/v1/reports/financial-summary"+q+"&range=today",{token:b.token,status:403});
await request("/v1/reports/financial-summary"+q+"&range=today",{status:401});
const ledger=JSON.parse(sql("SELECT json_build_object('sales',(SELECT count(*) FROM sales WHERE business_id='"+a.businessId+"'),'returns',(SELECT count(*) FROM return_cases WHERE business_id='"+a.businessId+"'),'stock',(SELECT quantity FROM inventory_valuations WHERE business_id='"+a.businessId+"' AND item_id='"+item+"' AND branch_id='"+a.branchId+"' AND location_type='AVAILABLE'),'value',(SELECT value_minor FROM inventory_valuations WHERE business_id='"+a.businessId+"' AND item_id='"+item+"' AND branch_id='"+a.branchId+"' AND location_type='AVAILABLE'),'pending',(SELECT count(*) FROM sync_mutations WHERE business_id='"+a.businessId+"' AND status='RECEIVED'))"));
assert.deepEqual(ledger,{sales:1,returns:1,stock:38,value:7600,pending:0});
console.log("Packaged merchant pilot: actual HTTP onboarding, purchase conversion, fractional POS, return, idempotency, stock and finance reconciliation, insufficient-stock guard, cross-tenant denial passed. Synthetic CI only.");

// Exercise the real packaged retry-aware worker once against the transactions
// already posted above, not fabricated events or a substitute acknowledgement.
const tableNames=["sales","sale_lines","payments","purchases","purchase_lines","supplier_payable_ledger","return_cases","return_lines","refund_transactions","inventory_movements","inventory_valuations","audit_events","sync_mutations"];
const financialSnapshot=()=>Object.fromEntries(tableNames.map(table=>[table,sql("SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb)::text FROM "+table+" t")]));
const canonicalOutbox=()=>sql("SELECT COALESCE(jsonb_agg(to_jsonb(o)-'published_at' ORDER BY o.id),'[]'::jsonb)::text FROM outbox_events o");
const beforeFinance=financialSnapshot(),beforeEvents=canonicalOutbox();
const events=JSON.parse(beforeEvents);
assert.ok(events.length>=3&&events.length<=25);
assert.ok(events.every(e=>e.business_id===a.businessId&&e.branch_id===a.branchId));
for(const type of ["PURCHASE_RECEIVED","SALE_COMPLETED","RETURN_ACCEPTED"])assert.ok(events.some(e=>e.event_type===type),type);
assert.equal(Number(sql("SELECT count(*) FROM outbox_events WHERE published_at IS NULL")),events.length);
assert.deepEqual((await request("/v1/intelligence/activity-feed"+q,{token:a.token})).items,[]);
assert.equal((await request("/v1/intelligence/activity-feed/status"+q,{token:a.token})).pending,events.length);
const {createPool}=await import(pathToFileURL(path.join(runtime,"apps/api/dist/db.js")).href);
const {deliverDueInternalEventFeedBatch}=await import(pathToFileURL(path.join(runtime,"apps/api/dist/commerce/internal-event-feed.js")).href);
const pool=createPool();
try{
 const result=await deliverDueInternalEventFeedBatch(pool,25);
 assert.deepEqual(result,{selected:events.length,acknowledged:events.length,retrying:0,reviewRequired:0,destination:"INTERNAL_BUSINESS_EVENT_FEED"});
 assert.equal(sql("SELECT count(*) FROM outbox_events WHERE published_at IS NULL"),"0");
 assert.equal(Number(sql("SELECT count(*) FROM business_event_feed")),events.length);
 assert.equal(sql("SELECT count(*) FROM outbox_events o LEFT JOIN business_event_feed f ON f.outbox_event_id=o.id WHERE f.outbox_event_id IS NULL OR f.business_id<>o.business_id OR f.branch_id IS DISTINCT FROM o.branch_id OR f.aggregate_type<>o.aggregate_type OR f.aggregate_id<>o.aggregate_id OR f.event_type<>o.event_type OR f.occurred_at<>o.occurred_at OR o.published_at IS NULL"),"0");
 const receipts=sql("SELECT jsonb_agg(to_jsonb(f) ORDER BY f.outbox_event_id)::text FROM business_event_feed f");
 const feed=await request("/v1/intelligence/activity-feed"+q,{token:a.token});
 assert.deepEqual(feed.items.map(e=>e.id).sort(),events.map(e=>e.id).sort());
 assert.ok(feed.items.every(e=>!("payload" in e)&&!("providerReference" in e)));
 await request("/v1/intelligence/activity-feed"+q,{token:b.token,status:403});
 await request("/v1/intelligence/activity-feed"+q,{status:401});
 assert.deepEqual((await request("/v1/intelligence/activity-feed?businessId="+b.businessId+"&branchId="+b.branchId,{token:b.token})).items,[]);
 assert.equal((await request("/v1/intelligence/activity-feed/status"+q,{token:a.token})).pending,0);
 // New connection/process-equivalent invocation: no duplicate or modified receipt.
 assert.equal((await deliverDueInternalEventFeedBatch(pool,25)).selected,0);
 assert.equal(sql("SELECT jsonb_agg(to_jsonb(f) ORDER BY f.outbox_event_id)::text FROM business_event_feed f"),receipts);
 assert.deepEqual(financialSnapshot(),beforeFinance);
 assert.equal(canonicalOutbox(),beforeEvents);
 console.log("Packaged internal feed: actual merchant events delivered with exact identity, no financial row changes, tenant isolation and repeat tick verified. Synthetic CI only.");
}finally{await pool.end();}
