import {describe,it,expect} from "vitest";
import {buildReversal,guardedReversal,returnable,canReverseSale,availableDispositions} from "./sale-reversal";
import type {MobileSaleDetail,MobileCatalogItem} from "./api-client";
const sale={id:"s",businessId:"b",branchId:"br",status:"COMPLETED",customer:null,lines:[{id:"l",itemKind:"PRODUCT",quantity:3,quantityReturned:1,quantityReturnable:2}]} as MobileSaleDetail;
describe("native sale reversals",()=>{
 it("enforces remaining quantity and role boundary",()=>{
   expect(returnable(sale.lines[0]!)).toBe(2);
   expect(canReverseSale("POS_ATTENDANT")).toBe(false);
   expect(()=>buildReversal(sale,"Reason","CASH",[{saleLineId:"l",quantity:3,disposition:"RESTOCK"}],[],[],false)).toThrow();
 });
 it("does not restock services or refund credit without a customer",()=>{
   expect(availableDispositions({...sale.lines[0]!,itemKind:"SERVICE"})).toEqual(["NOT_APPLICABLE"]);
   expect(()=>buildReversal(sale,"Reason","CUSTOMER_CREDIT",[{saleLineId:"l",quantity:1,disposition:"RESTOCK"}],[],[],false)).toThrow();
 });
 it("sends canonical exchange line inputs, not client-set financial totals",()=>{
   const item={id:"p",businessId:"b",active:true,units:[{code:"each",canSell:true,defaultSalePriceMinor:200}]} as MobileCatalogItem;
   const x=buildReversal(sale,"Reason","CASH",[{saleLineId:"l",quantity:1,disposition:"RESTOCK"}],[{itemId:"p",saleUnitCode:"each",quantity:1}],[item],true);
   expect(x.type).toBe("EXCHANGE_CREATE");expect(x.payload).not.toHaveProperty("netDifferenceMinor");
 });
});

it("requires the server guard and includes the exact reviewed refund amount",()=>{
 const guarded={...sale,reversalAmountGuard:true,lines:[{...sale.lines[0]!,unitNetMinor:1000,unitTaxMinor:0}]};
 const request=buildReversal(guarded,"Reason","CASH",[{saleLineId:"l",quantity:1,disposition:"RESTOCK"}],[],[],false);
 expect(()=>guardedReversal(sale,request,[])).toThrow();
 expect(guardedReversal(guarded,request,[]).payload).toMatchObject({expectedRefundTotalMinor:1000});
});


describe("native reversal financial input integrity",()=>{
 const guarded={...sale,reversalAmountGuard:true,lines:[{...sale.lines[0]!,unitNetMinor:1000,unitTaxMinor:0}]};
 const item={id:"p",businessId:"b",active:true,units:[{code:"each",canSell:true,defaultSalePriceMinor:200}]} as MobileCatalogItem;
 const returned=[{saleLineId:"l",quantity:1,disposition:"RESTOCK" as const}];
 const replacements=[{itemId:"p",saleUnitCode:"each",quantity:1}];
 it("fails closed on unknown, nonfinite, negative or inconsistent return quantities",()=>{
  for(const patch of [{quantity:NaN},{quantityReturned:NaN},{quantityReturnable:NaN},{quantity:Infinity},{quantityReturned:-1},{quantityReturned:4},{quantityReturnable:-1}]){
   const changed={...guarded,lines:[{...guarded.lines[0]!, ...patch}]};
   expect(returnable(changed.lines[0]!)).toBe(0);
   expect(()=>buildReversal(changed,"Reason","CASH",returned,[],[],false)).toThrow();
  }
 });
 it("rejects quantities exceeding supported precision and bounds",()=>{
  const changed={...guarded,lines:[{...guarded.lines[0]!,quantity:2000000,quantityReturned:0,quantityReturnable:2000000}]};
  for(const quantity of [0,1.000000001,1000001,Infinity,NaN])expect(()=>buildReversal(changed,"Reason","CASH",[{...returned[0]!,quantity}],[],[],false)).toThrow();
 });
 it("selects only the unique active same-business replacement price",()=>{
  const wrong={...item,businessId:"other",units:[{...item.units[0]!,defaultSalePriceMinor:900}]};
  const request=buildReversal(guarded,"Reason","CASH",returned,replacements,[wrong,item],true);
  expect(guardedReversal(guarded,request,[wrong,item]).payload).toMatchObject({expectedNetDifferenceMinor:-800});
  for(const catalog of [[wrong],[item,item],[{...item,active:false}],[{...item,units:[{...item.units[0]!,defaultSalePriceMinor:NaN}]}],[{...item,units:[{...item.units[0]!,defaultSalePriceMinor:-1}]}]])
   expect(()=>guardedReversal(guarded,request,catalog)).toThrow();
 });
 it("revalidates original sale identity and quantities during confirmation",()=>{
  const request=buildReversal(guarded,"Reason","CASH",returned,[],[],false);
  expect(()=>guardedReversal({...guarded,id:"other"},request,[])).toThrow();
  expect(()=>guardedReversal({...guarded,lines:[{...guarded.lines[0]!,quantityReturned:3,quantityReturnable:0}]},request,[])).toThrow();
 });
 it("rejects negative or unsafe original monetary values",()=>{
  const request=buildReversal(guarded,"Reason","CASH",returned,[],[],false);
  for(const patch of [{unitNetMinor:-1},{unitTaxMinor:-1},{unitNetMinor:NaN},{unitNetMinor:Number.MAX_SAFE_INTEGER,unitTaxMinor:1}])
   expect(()=>guardedReversal({...guarded,lines:[{...guarded.lines[0]!,...patch}]},request,[])).toThrow();
 });
});
