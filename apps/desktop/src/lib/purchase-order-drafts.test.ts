import {it,expect} from "vitest";
import {parsePurchaseCatalog,buildPurchaseDraft,newPurchaseDraft,canDraftPurchaseOrders} from "./purchase-order-drafts.js";
import type {SupplierContact} from "./supplier-directory.js";
const id="11111111-1111-4111-8111-111111111111",b="22222222-2222-4222-8222-222222222222",branch="33333333-3333-4333-8333-333333333333",scope={businessId:b,branchId:branch,currencyCode:"TND"};
const item={id,businessId:b,name:"Item",sku:null,active:true,trackStock:true,kind:"PRODUCT",units:[{code:"BOX",label:"Box",canPurchase:true}]};
const catalog=parsePurchaseCatalog({items:[item]},b),supplier={id,active:true} as SupplierContact;
const draft={...newPurchaseDraft(id),supplierId:id,delivery:"2027-01-01",lines:[{itemId:id,purchaseUnitCode:"BOX",quantity:"2.5",cost:"1.234"}]};
it("uses exact business-currency purchase unit costs",()=>{
 expect(buildPurchaseDraft(draft,scope,[supplier],catalog)).toMatchObject({clientRequestId:id,expectedCurrencyCode:"TND",lines:[{quantity:2.5,unitCostMinor:1234}]});
 expect(()=>buildPurchaseDraft(draft,{...scope,currencyCode:"XOF"},[supplier],catalog)).toThrow();
 expect(()=>buildPurchaseDraft({...draft,lines:[...draft.lines,...draft.lines]},scope,[supplier],catalog)).toThrow();
 expect(()=>buildPurchaseDraft(draft,scope,[{...supplier,active:false}],catalog)).toThrow();
 expect(()=>parsePurchaseCatalog({items:[{...item,businessId:"foreign"}]},b)).toThrow();
 expect(canDraftPurchaseOrders("INVENTORY")).toBe(true);expect(canDraftPurchaseOrders("ACCOUNTANT")).toBe(false);
});
