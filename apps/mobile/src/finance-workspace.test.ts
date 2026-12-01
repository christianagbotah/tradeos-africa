import {describe,it,expect} from "vitest";
import {canReadFinance,canRecordExpense,canManageTreasury,expenseInput,transferInput} from "./finance-workspace";
import type {MobileTreasuryAccount,MobileExpenseCategory} from "./api-client";
const account={id:"a",businessId:"b",branchId:"br",method:"CASH",currencyCode:"GHS",active:true,balanceMinor:2000,allowNegative:false} as MobileTreasuryAccount;
const category={id:"c",active:true} as MobileExpenseCategory;
describe("native finance",()=>{
 it("matches backend role boundaries",()=>{
  expect(canReadFinance("VIEWER")).toBe(true);
  expect(canRecordExpense("CASHIER")).toBe(true);
  expect(canManageTreasury("CASHIER")).toBe(false);
  expect(canReadFinance("POS_ATTENDANT")).toBe(false);
 });
 it("records expense against selected category and account with exact minor amount",()=>{
  expect(expenseInput(account,category,"12.30","Transport","","b","br","GHS")).toMatchObject({type:"EXPENSE_CREATE",payload:{categoryId:"c",moneyAccountId:"a",amountMinor:1230,description:"Transport"}});
  expect(()=>expenseInput(account,category,"20.01","Transport","","b","br","GHS")).toThrow();
  expect(()=>expenseInput(account,{...category,active:false},"1","Transport","","b","br","GHS")).toThrow();
 });
 it("requires distinct same-scope accounts and adequate funds",()=>{
  const destination={...account,id:"d",method:"BANK"};
  expect(transferInput(account,destination,"10","deposit","b","br","GHS").payload).toMatchObject({sourceAccountId:"a",destinationAccountId:"d",amountMinor:1000});
  expect(()=>transferInput(account,account,"1","deposit","b","br","GHS")).toThrow();
  expect(()=>transferInput(account,{...destination,businessId:"other"},"1","deposit","b","br","GHS")).toThrow();
 });
});

it("uses configured currency precision for expenses and transfers",()=>{
 const xof={...account,currencyCode:"XOF"},tnd={...account,currencyCode:"TND"},dest={...tnd,id:"d",method:"BANK"};
 expect(expenseInput(xof,category,"500","Transport","","b","br","XOF").payload.amountMinor).toBe(500);
 expect(()=>expenseInput(xof,category,"1.25","Transport","","b","br","XOF")).toThrow();
 expect(transferInput(tnd,dest,"1.234","Deposit","b","br","TND").payload.amountMinor).toBe(1234);
 expect(()=>transferInput(tnd,dest,"1.2345","Deposit","b","br","TND")).toThrow();
});


describe("native treasury balance and scope integrity",()=>{
 it("does not treat missing or malformed branch identity as a shared account",()=>{
  for(const branchId of ["",undefined,"other"]){
   const invalid={...account,branchId} as MobileTreasuryAccount;
   expect(()=>expenseInput(invalid,category,"1","Transport","","b","br","GHS")).toThrow();
  }
  expect(expenseInput({...account,branchId:null},category,"1","Transport","","b","br","GHS").payload).toMatchObject({amountMinor:100});
 });
 it("blocks outgoing transactions on unknown or imprecise balances",()=>{
  for(const balanceMinor of [NaN,Infinity,0.5,Number.MAX_SAFE_INTEGER+1]){
   const invalid={...account,balanceMinor};
   expect(()=>expenseInput(invalid,category,"1","Transport","","b","br","GHS")).toThrow();
   expect(()=>transferInput(invalid,{...account,id:"d"},"1","Deposit","b","br","GHS")).toThrow();
  }
 });
 it("checks destination and source arithmetic even for permitted negative accounts",()=>{
  expect(()=>transferInput(account,{...account,id:"d",balanceMinor:Number.MAX_SAFE_INTEGER},"1","Deposit","b","br","GHS")).toThrow();
  expect(()=>transferInput({...account,allowNegative:true,balanceMinor:-Number.MAX_SAFE_INTEGER},{...account,id:"d"},"1","Deposit","b","br","GHS")).toThrow();
  expect(transferInput({...account,allowNegative:true,balanceMinor:0},{...account,id:"d"},"1","Deposit","b","br","GHS").payload).toMatchObject({amountMinor:100});
 });
});
