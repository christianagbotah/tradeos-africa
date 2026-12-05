import {describe,expect,it} from "vitest";
import {canReadDesktopCustomers,canEditDesktopCustomers,verifiedCustomerDirectory,verifiedCustomerDetail,normalizeDesktopContact,canControlDesktopCredit,normalizeCreditControl,receiptAmount,eligibleReceivingAccounts,canRecordDesktopReceipt} from "./customer-directory.js";
const id="11111111-1111-4111-8111-111111111111",branch="22222222-2222-4222-8222-222222222222",now="2026-12-01T00:00:00Z";
const customer={id,name:"Ama",phone:null,email:null,active:true,balanceMinor:500,creditEnabled:true,creditLimitMinor:1000,availableCreditMinor:500,creditTermsDays:30,createdAt:now,updatedAt:now};
describe("Canonical desktop customer directory",()=>{
 it("does not invent values from legacy or malformed responses",()=>{
  expect(verifiedCustomerDirectory({customers:[customer]})).toBe(true);
  expect(verifiedCustomerDirectory({items:[customer]})).toBe(false);
  expect(verifiedCustomerDirectory({customers:[customer,customer]})).toBe(false);
  expect(verifiedCustomerDirectory({customers:[{...customer,balanceMinor:NaN}]})).toBe(false);
  expect(canReadDesktopCustomers("POS_ATTENDANT")).toBe(false);
  expect(canEditDesktopCustomers("VIEWER")).toBe(false);
 });
 it("validates exact customer, original obligation and ledger currency",()=>{
  const detail={customer,obligations:[{id,saleId:id,originalMinor:1000,openMinor:500,issuedAt:now,dueAt:now}],ledger:[{id,branchId:branch,currencyCode:"GHS",entryType:"SALE_CREDIT",balanceDeltaMinor:500,sourceType:"SALE",sourceId:id,actorName:null,occurredAt:now}]};
  expect(verifiedCustomerDetail(detail,id,"GHS")).toBe(true);
  expect(verifiedCustomerDetail(detail,branch,"GHS")).toBe(false);
  expect(verifiedCustomerDetail(detail,id,"USD")).toBe(false);
 });
 it("normalizes only contact fields",()=>{
  expect(normalizeDesktopContact({name:" Ama ",phone:"",email:" A@EXAMPLE.TEST "})).toEqual({name:"Ama",phone:null,email:"a@example.test"});
  expect(()=>normalizeDesktopContact({name:"",phone:"",email:""})).toThrow();
 });
});

it("uses exact currency precision and restricts credit control to approved roles",()=>{
 expect(canControlDesktopCredit("CASHIER")).toBe(false);
 expect(canControlDesktopCredit("ACCOUNTANT")).toBe(true);
 expect(normalizeCreditControl({enabled:true,limit:"123.45",terms:"30"},"GHS")).toEqual({creditLimitMinor:12345,creditTermsDays:30});
 expect(normalizeCreditControl({enabled:false,limit:"",terms:""},"GHS")).toEqual({creditLimitMinor:null,creditTermsDays:0});
 expect(()=>normalizeCreditControl({enabled:true,limit:"1.001",terms:"30"},"GHS")).toThrow();
 expect(()=>normalizeCreditControl({enabled:true,limit:"-10",terms:"30"},"GHS")).toThrow();
 expect(()=>normalizeCreditControl({enabled:true,limit:"1",terms:"3651"},"GHS")).toThrow();
 expect(()=>normalizeCreditControl({enabled:true,limit:"999999999999999999",terms:"30"},"GHS")).toThrow();
});

it("accepts only exact positive receipt amounts and scoped active accounts",()=>{
 expect(receiptAmount("12.34","GHS")).toBe(1234);
 for(const v of ["0","-1","1,000","1.001","1e2","999999999999999999"])expect(()=>receiptAmount(v,"GHS")).toThrow();
 expect(canRecordDesktopReceipt("SALES")).toBe(false);
 expect(canRecordDesktopReceipt("CASHIER")).toBe(true);
 const account={id,businessId:id,branchId:branch,name:"Till",method:"CASH",currencyCode:"GHS",active:true};
 expect(eligibleReceivingAccounts({accounts:[account,{...account,branchId:null},{...account,businessId:branch},{...account,branchId:id},{...account,currencyCode:"USD"},{...account,active:false}]},id,branch,"GHS")).toEqual([account,{...account,branchId:null}]);
 expect(()=>eligibleReceivingAccounts({},id,branch,"GHS")).toThrow();
});
