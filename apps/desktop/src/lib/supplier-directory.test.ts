import {describe,it,expect} from "vitest";
import {parseSupplierDirectory,parseSupplierDetail,supplierForm,normalizeSupplierForm,parseSupplierSaved} from "./supplier-directory.js";
const id="11111111-1111-4111-8111-111111111111",business="22222222-2222-4222-8222-222222222222",branch="33333333-3333-4333-8333-333333333333",at="2026-12-01T00:00:00Z";
const supplier={id,name:"Synthetic supplier",phone:null,email:null,address:null,active:true,paymentTermsDays:30,createdAt:at,updatedAt:at};
const obligation={id,purchaseId:id,branchId:branch,currencyCode:"GHS",originalMinor:1000,openMinor:800,issuedAt:at,dueAt:at};
const ledger={id,branchId:branch,currencyCode:"GHS",balanceDeltaMinor:800,method:"SUPPLIER_CREDIT",sourceType:"PURCHASE",occurredAt:at};
const total={currencyCode:"GHS",balanceMinor:800,ledgerCount:1,openMinor:800,obligationCount:1};
const detail={businessId:business,supplier:{...supplier,balanceMinor:99999},currencyTotals:[total],obligations:[obligation],ledger:[ledger]};
describe("Scoped supplier evidence",()=>{
 it("drops ambiguous mixed aggregate and extra data",()=>{
  expect(parseSupplierDirectory({businessId:business,suppliers:[detail.supplier]},business)).toEqual([supplier]);
  expect(parseSupplierDetail(detail,business,id)).toEqual({supplier,currencyTotals:[total],obligations:[obligation],ledger:[ledger]});
 });
 it("rejects wrong scope, invalid counts and mismatched signed amounts",()=>{
  for(const bad of [{...detail,businessId:"other"},{...detail,currencyTotals:[{...total,openMinor:801}]},{...detail,currencyTotals:[{...total,balanceMinor:801}]},{...detail,currencyTotals:[{...total,ledgerCount:2}]},{...detail,ledger:[{...ledger,currencyCode:"USD"}]}])expect(()=>parseSupplierDetail(bad,business,id)).toThrow();
 });
});

it("normalizes profile changes without granting inventory payment terms",()=>{
 const form={...supplierForm(),name:"  Example supplier ",email:" SALES@EXAMPLE.TEST ",terms:"30"};
 expect(normalizeSupplierForm(form,"INVENTORY")).toEqual({name:"Example supplier",email:"sales@example.test",phone:null,address:null});
 expect(normalizeSupplierForm(form,"ACCOUNTANT")).toMatchObject({paymentTermsDays:30});
 expect(()=>normalizeSupplierForm(form,"VIEWER")).toThrow();
 expect(()=>normalizeSupplierForm({...form,terms:"3651"},"OWNER")).toThrow();
 const payload=normalizeSupplierForm(form,"OWNER");
 const row={id:"11111111-1111-4111-8111-111111111111",...payload,active:true,createdAt:"2026-12-01T00:00:00Z",updatedAt:"2026-12-01T00:00:00Z"};
 expect(parseSupplierSaved({businessId:"b",supplier:row},"b",payload).id).toBe(row.id);
 expect(()=>parseSupplierSaved({businessId:"other",supplier:row},"b",payload)).toThrow();
 expect(()=>parseSupplierSaved({businessId:"b",supplier:{...row,name:"Different"}},"b",payload)).toThrow();
 const edit=normalizeSupplierForm({...supplierForm(parseSupplierSaved({businessId:"b",supplier:row},"b",payload)),active:false},"OWNER");
 expect(edit.active).toBe(false);
});
