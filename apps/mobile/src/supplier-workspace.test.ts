import {describe,it,expect} from "vitest";
import {supplierInput,purchaseInput,supplierPayment,verifiedSupplierPayable,canManageSuppliers,canPaySuppliers} from "./supplier-workspace";
import type {MobileSupplier,MobileCatalogItem,MobileSupplierDetail} from "./api-client";
const supplier={id:"s",active:true,balanceMinor:1000} as MobileSupplier;
const item={id:"i",businessId:"b",active:true,kind:"PRODUCT",trackStock:true,units:[{code:"box",canPurchase:true}]} as MobileCatalogItem;
describe("native suppliers",()=>{
 it("preserves role restrictions on payment terms",()=>{
 const draft={name:"Supplier",phone:"",email:"",address:"",terms:"30"};
 expect(supplierInput(draft,"INVENTORY")).not.toHaveProperty("paymentTermsDays");
 expect(supplierInput(draft,"ACCOUNTANT")).toHaveProperty("paymentTermsDays",30);
 expect(canManageSuppliers("CASHIER")).toBe(false);expect(canPaySuppliers("INVENTORY")).toBe(false);
 });
 it("uses eligible purchase units and exact unit cost",()=>{
 const lines=[{itemId:"i",purchaseUnitCode:"box",quantity:"2",cost:"12.34"}];
 expect(purchaseInput(supplier,lines,[item],"b","invoice","SUPPLIER_CREDIT").payload).toMatchObject({lines:[{itemId:"i",purchaseUnitCode:"box",quantity:2,unitCostMinor:1234}]});
 expect(()=>purchaseInput(supplier,lines,[item],"b","","CASH")).toThrow();
 expect(()=>purchaseInput(supplier,lines,[item],"other","","SUPPLIER_CREDIT")).toThrow();
 });
 it("prevents overpayment and requires a paying account",()=>{
 expect(()=>supplierPayment(supplier,"10.01","CASH","a","")).toThrow();
 expect(()=>supplierPayment(supplier,"10","CASH","","")).toThrow();
 expect(supplierPayment(supplier,"10","CASH","a","ref").payload).toMatchObject({amountMinor:1000,moneyAccountId:"a"});
 });
});

it("parses purchase and payment amounts with the actual currency exponent",()=>{
 const line={itemId:"i",purchaseUnitCode:"box",quantity:"2",cost:"500"};
 expect(purchaseInput(supplier,[line],[item],"b","","SUPPLIER_CREDIT",undefined,"XOF").payload).toMatchObject({lines:[{unitCostMinor:500}]});
 expect(purchaseInput(supplier,[{...line,cost:"1.234"}],[item],"b","","SUPPLIER_CREDIT",undefined,"TND").payload).toMatchObject({lines:[{unitCostMinor:1234}]});
 expect(()=>purchaseInput(supplier,[{...line,cost:"1.2"}],[item],"b","","SUPPLIER_CREDIT",undefined,"XOF")).toThrow();
 expect(supplierPayment(supplier,"500","CASH","a","","UGX").payload.amountMinor).toBe(500);
 expect(()=>supplierPayment(supplier,"1,00","CASH","a","","GHS")).toThrow();
});

it("does not use a mixed-currency legacy balance for a supplier payment",()=>{
 const at="2026-12-01T00:00:00Z";
 const detail:MobileSupplierDetail={businessId:"b",supplier:{...supplier,balanceMinor:9000},currencyTotals:[{currencyCode:"GHS",balanceMinor:500,openMinor:0,ledgerCount:1,obligationCount:0},{currencyCode:"USD",balanceMinor:8500,openMinor:0,ledgerCount:1,obligationCount:0}],obligations:[],ledger:[{id:"g",currencyCode:"GHS",balanceDeltaMinor:500,method:"SUPPLIER_CREDIT",sourceType:"PURCHASE",occurredAt:at},{id:"u",currencyCode:"USD",balanceDeltaMinor:8500,method:"SUPPLIER_CREDIT",sourceType:"PURCHASE",occurredAt:at}]};
 expect(verifiedSupplierPayable(detail,"b","GHS")).toBe(500);
 expect(verifiedSupplierPayable(detail,"b","USD")).toBe(8500);
 expect(verifiedSupplierPayable(detail,"b","XOF")).toBe(0);
 const {currencyTotals:legacyTotals,...legacy}=detail;expect(verifiedSupplierPayable(legacy,"b","GHS")).toBeNull();
 expect(verifiedSupplierPayable(detail,"foreign","GHS")).toBeNull();
 expect(verifiedSupplierPayable({...detail,ledger:detail.ledger.slice(1)},"b","GHS")).toBeNull();
 expect(verifiedSupplierPayable({...detail,currencyTotals:[{...detail.currencyTotals![0]!,balanceMinor:501},detail.currencyTotals![1]!]},"b","GHS")).toBeNull();
});


it("rejects unknown supplier payable amounts and inactive suppliers",()=>{
 for(const balanceMinor of [NaN,Infinity,-1,100.5,Number.MAX_SAFE_INTEGER+1])expect(()=>supplierPayment({...supplier,balanceMinor},"1","CASH","a","")).toThrow();
 expect(()=>supplierPayment({...supplier,active:false},"1","CASH","a","")).toThrow();
 expect(()=>supplierPayment(supplier,"1","CASH"," ","")).toThrow();
});
