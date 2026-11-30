import {afterAll,beforeAll,beforeEach,describe,expect,it} from "vitest";
import {buildApp} from "../src/app.js";
import {createPool} from "../src/db.js";

process.env.DATABASE_URL??="postgresql://tradeos:tradeos@127.0.0.1:5432/tradeos_ci";
const pool=createPool(),app=buildApp(pool);
beforeAll(async()=>{await app.ready();});
beforeEach(async()=>{await pool.query("TRUNCATE TABLE app_users,businesses CASCADE");});
afterAll(async()=>{await app.close();await pool.end();});

describe("SME hardware: separate variants and fractional bulk conversions",()=>{
 it("reconciles purchase, offline fractional sale, return, replay and stock insufficiency",async()=>{
  const registration=await app.inject({method:"POST",url:"/v1/auth/register",payload:{
   displayName:"Synthetic Hardware Owner",email:"hardware-ledger@tradeos.test",password:"TradeOS-Test-1234",
   platform:"WEB",deviceKey:"hardware-ledger-device",appVersion:"test"}});
  expect(registration.statusCode).toBe(201);
  const headers={authorization:"Bearer "+registration.json().session.accessToken};
  const post=async(url:string,payload:unknown)=>{
   const response=await app.inject({method:"POST",url,headers,payload});
   expect(response.statusCode,response.body).toBe(201);return response.json();
  };
  const onboard=await post("/v1/onboarding/business",{name:"Synthetic hardware shop",businessType:"RETAIL_HARDWARE",branchName:"Main",currencyCode:"GHS"});
  const businessId=onboard.business.id as string,branchId=onboard.branch.id as string;
  const product=async(name:string,sku:string,stock:string,bulk:string,factor:number,price:number)=>
   (await post("/v1/catalog/items",{businessId,name,sku,kind:"PRODUCT",trackStock:true,stockUnitCode:stock,
    units:[{code:stock,label:stock,canStock:true,canSell:true,defaultSalePriceMinor:price},{code:bulk,label:bulk,canPurchase:true}],
    conversions:[{fromUnitCode:bulk,toUnitCode:stock,factor}]})).item.id as string;
  const large=await product("Wire nails 3 inch","NAIL-WIRE-3","lb","box",20,1000);
  const small=await product("Wire nails 2 inch","NAIL-WIRE-2","lb","box",10,1200);
  const paper=await product("Sandpaper 80 grit","SAND-80","yard","coil",20,800);
  expect(new Set([large,small,paper]).size).toBe(3);
  const supplierId=(await post("/v1/suppliers",{businessId,name:"Synthetic hardware wholesaler"})).supplier.id;
  const make=(id:string,mutationType:string,payload:unknown)=>({clientId:"hardware-ledger-device",clientMutationId:id,businessId,branchId,
    mutationType,occurredAt:"2026-11-28T12:00:00Z",payload});
  const sync=async(mutations:ReturnType<typeof make>[])=>{
   const response=await app.inject({method:"POST",url:"/v1/sync",headers,payload:{mutations}});
   expect(response.statusCode,response.body).toBe(200);return response.json().mutationResults;
  };
  const purchase=make("hardware-opening","PURCHASE_RECEIVE_CREATE",{supplierId,settlementMethod:"SUPPLIER_CREDIT",lines:[
   {itemId:large,purchaseUnitCode:"box",quantity:2,unitCostMinor:4000},
   {itemId:small,purchaseUnitCode:"box",quantity:1,unitCostMinor:3000},
   {itemId:paper,purchaseUnitCode:"coil",quantity:1,unitCostMinor:8000}]});
  expect((await sync([purchase]))[0]).toMatchObject({status:"APPLIED"});
  const balances=async()=>{
   const result=await pool.query<{item_id:string;quantity:string;value_minor:string}>("SELECT item_id,quantity,value_minor FROM inventory_valuations WHERE business_id=$1 AND branch_id=$2 AND location_type='AVAILABLE'",[businessId,branchId]);
   return Object.fromEntries(result.rows.map(r=>[r.item_id,[Number(r.quantity),Number(r.value_minor)]]));
  };
  expect(await balances()).toEqual({[large]:[40,8000],[small]:[10,3000],[paper]:[20,8000]});
  const sale=make("hardware-sale","SALE_CREATE",{currencyCode:"GHS",paymentMethod:"CASH",lines:[
   {itemId:large,saleUnitCode:"lb",quantity:2.5,expectedUnitPriceMinor:1000},
   {itemId:small,saleUnitCode:"lb",quantity:1,expectedUnitPriceMinor:1200},
   {itemId:paper,saleUnitCode:"yard",quantity:1.25,expectedUnitPriceMinor:800}]});
  const sold=(await sync([sale]))[0];
  expect(sold).toMatchObject({status:"APPLIED",result:{totalMinor:4700,status:"COMPLETED"}});
  expect((await sync([sale]))[0].result).toEqual(sold.result);
  expect(await balances()).toEqual({[large]:[37.5,7500],[small]:[9,2700],[paper]:[18.75,7500]});
  const lines=(await pool.query<{id:string;item_id:string;line_cost_minor:string}>("SELECT id,item_id,line_cost_minor FROM sale_lines WHERE sale_id=$1",[sold.result.saleId])).rows;
  const line=(item:string)=>lines.find(l=>l.item_id===item)!;
  expect(lines.reduce((n,l)=>n+Number(l.line_cost_minor),0)).toBe(1300);
  const returned=make("hardware-return","RETURN_CREATE",{originalSaleId:sold.result.saleId,reason:"Synthetic unused measured goods",refundMethod:"ORIGINAL_METHOD",lines:[
   {saleLineId:line(large).id,quantity:0.5,disposition:"RESTOCK"},
   {saleLineId:line(paper).id,quantity:0.25,disposition:"RESTOCK"}]});
  const first=(await sync([returned]))[0];expect(first.status,JSON.stringify(first)).toBe("APPLIED");
  expect((await sync([returned]))[0].result).toEqual(first.result);
  expect(await balances()).toEqual({[large]:[38,7600],[small]:[9,2700],[paper]:[19,7600]});
  expect((await sync([make("hardware-insufficient","SALE_CREATE",{paymentMethod:"CASH",lines:[{itemId:small,saleUnitCode:"lb",quantity:9.25}]})]))[0]).toMatchObject({status:"REJECTED",errorCode:"INSUFFICIENT_STOCK"});
  const ledger=(await pool.query(`SELECT
    (SELECT count(*)::int FROM sales WHERE business_id=$1) AS sales,
    (SELECT count(*)::int FROM purchases WHERE business_id=$1) AS purchases,
    (SELECT count(*)::int FROM return_cases WHERE business_id=$1) AS returns,
    (SELECT COALESCE(sum(line_cost_minor),0)::int FROM sale_lines WHERE business_id=$1) AS cogs,
    (SELECT COALESCE(sum(cogs_reversal_minor),0)::int FROM return_cases WHERE business_id=$1) AS reversal,
    (SELECT COALESCE(sum(amount_delta_minor),0)::int FROM cashbook_entries WHERE business_id=$1 AND entry_type IN ('SALE_RECEIPT','SALE_REFUND')) AS net_cash,
    (SELECT COALESCE(sum(amount_minor),0)::int FROM refund_transactions WHERE business_id=$1 AND status='SUCCEEDED') AS refund,
    (SELECT count(*)::int FROM sync_mutations WHERE business_id=$1 AND status='RECEIVED') AS pending`,[businessId])).rows[0];
  expect(ledger).toEqual({sales:1,purchases:1,returns:1,cogs:1300,reversal:200,net_cash:4000,refund:700,pending:0});
 },30000);
});
