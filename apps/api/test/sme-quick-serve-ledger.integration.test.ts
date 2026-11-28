import {afterAll,beforeAll,beforeEach,describe,expect,it} from "vitest";
import {buildApp} from "../src/app.js";
import {createPool} from "../src/db.js";

// Disposable PostgreSQL only: never execute against a merchant database.
process.env.DATABASE_URL??="postgresql://tradeos:tradeos@127.0.0.1:5432/tradeos_ci";
const pool=createPool(),app=buildApp(pool);
beforeAll(async()=>{await app.ready();});
beforeEach(async()=>{await pool.query("TRUNCATE TABLE app_users,businesses CASCADE");});
afterAll(async()=>{await app.close();await pool.end();});

describe("SME food vendor: actual 22 walk-in checkouts and financial ledger",()=>{
  it("preserves distinct seller prices, tracks physical portions, and posts every receipt exactly once",async()=>{
    const registration=await app.inject({method:"POST",url:"/v1/auth/register",payload:{
      displayName:"Synthetic Food Vendor",email:"food-vendor-queue@tradeos.test",password:"TradeOS-Test-1234",
      platform:"WEB",deviceKey:"food-vendor-device",appVersion:"test"}});
    expect(registration.statusCode).toBe(201);
    const headers={authorization:"Bearer "+registration.json().session.accessToken};
    const post=async(url:string,payload:unknown)=>{
      const response=await app.inject({method:"POST",url,headers,payload});
      expect(response.statusCode,response.body).toBe(201);return response.json();
    };
    const onboard=await post("/v1/onboarding/business",{name:"Synthetic waakye stall",businessType:"FOOD",branchName:"Main",currencyCode:"GHS"});
    const businessId=onboard.business.id as string,branchId=onboard.branch.id as string;
    const priced=(code:string,price:number)=>({code,label:code,canSell:true,defaultSalePriceMinor:price});
    const create=async(name:string,body:Record<string,unknown>)=>(await post("/v1/catalog/items",{businessId,name,...body})).item.id as string;
    const waakye=await create("Waakye",{kind:"PREPARED_PRODUCT",trackStock:false,units:[priced("ten",1000),priced("twelve",1200),priced("fifteen",1500)]});
    const gari=await create("Gari",{kind:"PREPARED_PRODUCT",trackStock:false,units:[priced("two",200),priced("five",500)]});
    const fish=await create("Fish",{kind:"PRODUCT",trackStock:true,stockUnitCode:"portion",units:[
      {code:"portion",label:"Portion",canStock:true,canPurchase:true},priced("small",1000),priced("large",2000)],
      conversions:[{fromUnitCode:"small",toUnitCode:"portion",factor:1},{fromUnitCode:"large",toUnitCode:"portion",factor:2}]});
    const egg=await create("Egg",{kind:"PRODUCT",trackStock:true,stockUnitCode:"piece",units:[
      {...priced("piece",800),canStock:true,canPurchase:true}]});
    const supplierId=(await post("/v1/suppliers",{businessId,name:"Synthetic ingredient supplier"})).supplier.id;
    const make=(id:string,type:string,payload:unknown)=>({clientId:"food-vendor-device",clientMutationId:id,businessId,branchId,
      mutationType:type,occurredAt:"2026-11-23T12:00:00Z",payload});
    const sync=async(mutations:ReturnType<typeof make>[])=>{
      const response=await app.inject({method:"POST",url:"/v1/sync",headers,payload:{mutations}});
      expect(response.statusCode,response.body).toBe(200);return response.json().mutationResults;
    };
    const purchase=(await sync([make("opening-purchase","PURCHASE_RECEIVE_CREATE",{supplierId,settlementMethod:"SUPPLIER_CREDIT",
      lines:[{itemId:fish,purchaseUnitCode:"portion",quantity:100,unitCostMinor:500},
             {itemId:egg,purchaseUnitCode:"piece",quantity:100,unitCostMinor:300}]})]))[0];
    expect(purchase.status).toBe("APPLIED");
    const options={
      w10:{itemId:waakye,unit:"ten",price:1000,fish:0,egg:0},w12:{itemId:waakye,unit:"twelve",price:1200,fish:0,egg:0},
      w15:{itemId:waakye,unit:"fifteen",price:1500,fish:0,egg:0},g2:{itemId:gari,unit:"two",price:200,fish:0,egg:0},
      g5:{itemId:gari,unit:"five",price:500,fish:0,egg:0},f10:{itemId:fish,unit:"small",price:1000,fish:1,egg:0},
      f20:{itemId:fish,unit:"large",price:2000,fish:2,egg:0},e:{itemId:egg,unit:"piece",price:800,fish:0,egg:1}
    };
    const baskets:(keyof typeof options)[][]=[
      ["w10","g2","f20","e"],["w12","e"],["w15","f10"],["w10","g5"],
      ["w12","f20"],["w10","g2","e"],["w15","e","e"],["w12","g2"],
      ["w10","f10","f20"],["w15","g5","f10"],["w15","f20","e"],["w10"],
      ["w12","e"],["w10","g2","g5"],["w15","f10","e"],["w12","f20","g2"],
      ["w10","e","f10"],["w12","g5","e"],["w15","g2"],["w10","f20"],
      ["w12","e","e","g2"],["w15","f10","g2","e"]
    ];
    let total=0,fishUsed=0,eggsUsed=0;
    const mutations=baskets.map((basket,index)=>{
      const grouped=new Map<string,{itemId:string;saleUnitCode:string;quantity:number;expectedUnitPriceMinor:number}>();
      for(const key of basket){
        const x=options[key];total+=x.price;fishUsed+=x.fish;eggsUsed+=x.egg;
        const existing=grouped.get(key);
        if(existing)existing.quantity++;else grouped.set(key,{itemId:x.itemId,saleUnitCode:x.unit,quantity:1,expectedUnitPriceMinor:x.price});
      }
      return make("walk-in-"+(index+1),"SALE_CREATE",{currencyCode:"GHS",paymentMethod:"CASH",lines:[...grouped.values()]});
    });
    const resultIds=new Set<string>();
    for(let i=0;i<mutations.length;i++){
      const result=(await sync([mutations[i]!]))[0];
      expect(result.status,JSON.stringify(result)).toBe("APPLIED");
      expect(result.result.totalMinor).toBe(baskets[i]!.reduce((sum,key)=>sum+options[key].price,0));
      expect(result.result.status).toBe("COMPLETED");resultIds.add(result.result.saleId);
      if(i===8||i===17)expect((await sync([mutations[i]!]))[0].result).toEqual(result.result);
    }
    expect(resultIds.size).toBe(22);
    // Delayed offline replay of the original queue never posts duplicate cash.
    for(let i=0;i<mutations.length;i+=5){
      const results=await sync(mutations.slice(i,i+5));expect(results.every((r:{status:string})=>r.status==="APPLIED")).toBe(true);
    }
    const first=mutations[0]!;
    expect((await sync([{...first,payload:{...(first.payload as object),paymentMethod:"MOMO"}}]))[0])
      .toMatchObject({status:"REJECTED",errorCode:"FINANCIAL_REPLAY_CONFLICT"});
    expect((await sync([make("insufficient-fish","SALE_CREATE",{paymentMethod:"CASH",lines:[{itemId:fish,saleUnitCode:"large",quantity:100}]})]))[0])
      .toMatchObject({status:"REJECTED",errorCode:"INSUFFICIENT_STOCK"});
    const amounts=(await pool.query(`SELECT
      (SELECT count(*)::int FROM sales WHERE business_id=$1 AND status='COMPLETED' AND customer_id IS NULL) AS sales,
      (SELECT COALESCE(sum(total_minor),0)::int FROM sales WHERE business_id=$1 AND status='COMPLETED') AS total,
      (SELECT count(*)::int FROM payments WHERE business_id=$1 AND status='SUCCEEDED' AND method='CASH') AS payments,
      (SELECT COALESCE(sum(amount_delta_minor),0)::int FROM cashbook_entries WHERE business_id=$1 AND entry_type='SALE_RECEIPT') AS cash,
      (SELECT COALESCE(sum(line_cost_minor),0)::int FROM sale_lines WHERE business_id=$1) AS cogs`,[businessId])).rows[0];
    expect(amounts).toEqual({sales:22,total,payments:22,cash:total,cogs:fishUsed*500+eggsUsed*300});
    for(const [id,used,cost] of [[fish,fishUsed,500],[egg,eggsUsed,300]] as const){
      const balance=(await pool.query("SELECT quantity::numeric::int AS quantity,value_minor::int AS value FROM inventory_valuations WHERE business_id=$1 AND branch_id=$2 AND item_id=$3 AND location_type='AVAILABLE'",[businessId,branchId,id])).rows[0];
      expect(balance).toEqual({quantity:100-used,value:(100-used)*cost});
    }
    expect((await pool.query("SELECT count(*)::int AS n FROM customers WHERE business_id=$1",[businessId])).rows[0].n).toBe(0);
  },30000);
});
