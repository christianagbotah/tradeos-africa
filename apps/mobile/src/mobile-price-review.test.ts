import {describe,it,expect} from "vitest";
import {verifyMobileQuote} from "./mobile-price-review";
import type {MobileCartLine} from "./pos-model";
const line:MobileCartLine={key:"food:plate",itemId:"food",name:"Waakye",sku:null,kind:"PRODUCT",unitCode:"plate",unitLabel:"Plate",priceMinor:1000,trackStock:false,stockUnitCode:null,availableStock:null,quantity:1.5};
const quote={branchId:"branch",customerId:null,lines:[{itemId:"food",unitCode:"plate",quantity:1.5,unitPriceMinor:801,lineTotalMinor:1202}],totalMinor:1202};
describe("Mobile POS reviewed server quote",()=>{
 it("requires the exact branch and line identities with safe server arithmetic",()=>{
  expect(verifyMobileQuote(quote,[line],"branch")).toEqual({cart:[{...line,priceMinor:801}],totalMinor:1202,changed:true});
  expect(line.priceMinor).toBe(1000);
  expect(verifyMobileQuote(quote,[{...line,priceMinor:801}],"branch")?.changed).toBe(false);
  expect(verifyMobileQuote(quote,[line],"other")).toBeNull();
  expect(verifyMobileQuote({...quote,customerId:"other"},[line],"branch")).toBeNull();
  expect(verifyMobileQuote({...quote,totalMinor:1201},[line],"branch")).toBeNull();
  expect(verifyMobileQuote({...quote,lines:[{...quote.lines[0],unitCode:"box"}]},[line],"branch")).toBeNull();
  expect(verifyMobileQuote({...quote,lines:[{...quote.lines[0],quantity:2}]},[line],"branch")).toBeNull();
  expect(verifyMobileQuote({...quote,lines:[{...quote.lines[0],unitPriceMinor:0.1}]},[line],"branch")).toBeNull();
 });
});
