import {describe,expect,it} from "vitest";
import {canReadDesktopCustomers,canEditDesktopCustomers,verifiedCustomerDirectory,verifiedCustomerDetail,normalizeDesktopContact} from "./customer-directory.js";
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
