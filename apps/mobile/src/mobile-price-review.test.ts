import {describe,it,expect} from "vitest";
import {verifyMobileQuote,mobilePriceReviewKey,mobileCheckoutQuoteReady} from "./mobile-price-review";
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

it("rejects stale cart and missing or changed quote at the checkout callback",()=>{
 const snapshot={phase:"READY",online:true,cart:[line],bootstrap:{status:"READY",user:{id:"user"},business:{id:"business"},branch:{id:"branch"},membership:{role:"CASHIER",staffId:"staff"}}} as unknown as import("./app-model").MobileAppSnapshot;
 const key=mobilePriceReviewKey(snapshot);
 expect(key).not.toBeNull();
 expect(mobileCheckoutQuoteReady(snapshot,key,undefined)).toBe(false);
 expect(mobileCheckoutQuoteReady(snapshot,key,quote)).toBe(false);
 const current={...snapshot,cart:[{...line,priceMinor:801}]};
 expect(mobileCheckoutQuoteReady(current,key,quote)).toBe(false);
 expect(mobileCheckoutQuoteReady(current,mobilePriceReviewKey(current),quote)).toBe(true);
 expect(mobileCheckoutQuoteReady({...current,online:false},null,undefined)).toBe(true);
 expect(mobileCheckoutQuoteReady({...current,online:false},mobilePriceReviewKey(current),quote)).toBe(false);
});
