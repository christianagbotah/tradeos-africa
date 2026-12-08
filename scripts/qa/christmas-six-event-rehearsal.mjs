import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {realpathSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import path from 'node:path';

// Synthetic hosted rehearsal only, never import a live runtime or credentials.
const [phase,runtimeArg,...extra]=process.argv.slice(2);
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');
assert.equal(process.env.DATABASE_URL,'postgresql://tradeos:tradeos@127.0.0.1:5432/tradeos_ci');
assert.equal(process.env.TRADEOS_HUBTEL_POS_ENABLED,'false');
assert.equal(process.env.TRADEOS_OUTBOX_INTERNAL_FEED_ENABLED,'false');
assert.ok(['seed','deliver'].includes(phase)&&extra.length===0);
const root=realpathSync(runtimeArg);
assert.equal(root,realpathSync(path.join(process.env.GITHUB_WORKSPACE,phase==='seed'?'previous':'candidate')));
const identity=phase==='seed'?'46ab0a6856a7214d90653a770705d8f6b5be23e7':'61fea9c28ebc99e373705ad26985be91e24d7cb3';
assert.equal(execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),identity);
const sql=query=>execFileSync('psql',['-X','-At','-v','ON_ERROR_STOP=1','-h','127.0.0.1','-p','5432','-U','tradeos','-d','tradeos_ci','-c',query],{encoding:'utf8',env:{PATH:process.env.PATH,PGPASSWORD:'tradeos'}}).trim();
const count=table=>Number(sql('SELECT count(*) FROM '+table));
const events=()=>JSON.parse(sql("SELECT COALESCE(jsonb_agg(to_jsonb(o)-'published_at' ORDER BY o.id),'[]'::jsonb)::text FROM outbox_events o"));
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const financialTables=['sales','sale_lines','payments','purchases','purchase_lines','supplier_payable_ledger','return_cases','return_lines','refund_transactions','inventory_movements','inventory_valuations','audit_events','sync_mutations'];
const financialSnapshot=()=>Object.fromEntries(financialTables.map(table=>[table,digest(JSON.parse(sql("SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb)::text FROM "+table+" t")))]));
const {createPool}=await import(pathToFileURL(path.join(root,'apps/api/dist/db.js')).href);
const pool=createPool();
try{
 if(phase==='seed'){
  assert.equal(Number(sql("SELECT count(*) FROM lightworld_schema_migrations WHERE state='APPLIED'")),60);
  assert.equal(count('outbox_events'),0);
  const {buildApp}=await import(pathToFileURL(path.join(root,'apps/api/dist/app.js')).href);
  const app=buildApp(pool);
  await app.ready();
  try{
   const device='christmas-rehearsal-'+randomUUID();
   async function request(url,payload,token,status=201){
    const res=await app.inject({method:'POST',url,payload,headers:token?{authorization:'Bearer '+token}:{}});
    assert.equal(res.statusCode,status,url);
    return res.json();
   }
   const registered=await request('/v1/auth/register',{displayName:'Synthetic Christmas merchant',email:'christmas-six-events@tradeos.test',password:'Pilot-'+randomUUID()+'!',platform:'WEB',deviceKey:device,appVersion:'rehearsal'});
   const token=registered.session.accessToken;
   const setup=await request('/v1/onboarding/business',{name:'Synthetic Christmas stock',businessType:'RETAIL_HARDWARE',branchName:'Main',currencyCode:'GHS',countryCode:'GH',timezone:'Africa/Accra'},token);
   const businessId=setup.business.id,branchId=setup.branch.id;
   const item=(await request('/v1/catalog/items',{businessId,name:'Synthetic Christmas nails',sku:'QA-CHRISTMAS-NAILS',kind:'PRODUCT',trackStock:true,stockUnitCode:'lb',units:[{code:'lb',label:'Pound',canStock:true,canSell:true,defaultSalePriceMinor:1000},{code:'box',label:'Box',canPurchase:true}],conversions:[{fromUnitCode:'box',toUnitCode:'lb',factor:20}]},token)).item.id;
   const supplier=(await request('/v1/suppliers',{businessId,name:'Synthetic wholesaler'},token)).supplier.id;
   async function sync(clientMutationId,mutationType,payload){
    const mutation={clientId:device,clientMutationId,businessId,branchId,mutationType,occurredAt:new Date().toISOString(),payload};
    const result=(await request('/v1/sync',{mutations:[mutation]},token,200)).mutationResults[0];
    assert.equal(result.status,'APPLIED',mutationType);
    return result;
   }
   await sync('christmas-purchase','PURCHASE_RECEIVE_CREATE',{supplierId:supplier,settlementMethod:'SUPPLIER_CREDIT',lines:[{itemId:item,purchaseUnitCode:'box',quantity:2,unitCostMinor:4000}]});
   for(let i=0;i<5;i++){
    const sold=await sync('christmas-sale-'+i,'SALE_CREATE',{currencyCode:'GHS',paymentMethod:'CASH',lines:[{itemId:item,saleUnitCode:'lb',quantity:1,expectedUnitPriceMinor:1000}]});
    assert.equal(sold.result.totalMinor,1000);
   }
   const pending=events();
   assert.equal(pending.length,6);assert.equal(pending.filter(e=>e.event_type==='SALE_COMPLETED').length,5);assert.equal(pending.filter(e=>e.event_type==='PURCHASE_RECEIVED').length,1);
   assert.ok(pending.every(e=>e.business_id===businessId&&e.branch_id===branchId));
   assert.equal(Number(sql('SELECT count(*) FROM outbox_events WHERE published_at IS NULL')),6);
   assert.equal(count('sales'),5);assert.equal(count('purchases'),1);
   // No customer records, raw event contents or credentials emitted.
   console.log('Previous runtime generated five canonical sales and one purchase; six unpublished events. Synthetic CI only.');
   console.log('EVENT_DIGEST='+digest(pending));
  }finally{await app.close();}
 }else{
  assert.equal(Number(sql("SELECT count(*) FROM lightworld_schema_migrations WHERE state='APPLIED'")),96);
  const before=events(),beforeFinance=financialSnapshot();
  assert.equal(before.length,6);
  assert.equal(digest(before),process.env.EXPECTED_EVENT_DIGEST,'Migration altered canonical source events');
  assert.equal(Number(sql('SELECT count(*) FROM outbox_events WHERE published_at IS NULL')),6);
  assert.equal(count('business_event_feed'),0);
  assert.equal(count('internal_event_feed_attempts'),0);
  const {deliverDueInternalEventFeedBatch}=await import(pathToFileURL(path.join(root,'apps/api/dist/commerce/internal-event-feed.js')).href);
  const result=await deliverDueInternalEventFeedBatch(pool,25);
  assert.deepEqual(result,{selected:6,acknowledged:6,retrying:0,reviewRequired:0,destination:'INTERNAL_BUSINESS_EVENT_FEED'});
  assert.equal(count('business_event_feed'),6);
  assert.equal(Number(sql('SELECT count(*) FROM outbox_events WHERE published_at IS NULL')),0);
  assert.equal(Number(sql("SELECT count(*) FROM outbox_events o JOIN business_event_feed f ON f.outbox_event_id=o.id AND f.business_id=o.business_id AND f.branch_id IS NOT DISTINCT FROM o.branch_id AND f.aggregate_type=o.aggregate_type AND f.aggregate_id=o.aggregate_id AND f.event_type=o.event_type AND f.occurred_at=o.occurred_at WHERE o.published_at IS NOT NULL")),6);
  assert.deepEqual(events(),before);
  assert.deepEqual(financialSnapshot(),beforeFinance);
  const receipts=digest(JSON.parse(sql('SELECT jsonb_agg(to_jsonb(f) ORDER BY f.outbox_event_id)::text FROM business_event_feed f')));
  const again=await deliverDueInternalEventFeedBatch(pool,25);
  assert.equal(again.selected,0);
  assert.equal(digest(JSON.parse(sql('SELECT jsonb_agg(to_jsonb(f) ORDER BY f.outbox_event_id)::text FROM business_event_feed f'))),receipts);
  assert.deepEqual(financialSnapshot(),beforeFinance);
  console.log('All six exact event receipts verified, zero unpublished events, 13 financial tables unchanged, replay no-op. Synthetic CI only.');
 }
}finally{await pool.end();}
