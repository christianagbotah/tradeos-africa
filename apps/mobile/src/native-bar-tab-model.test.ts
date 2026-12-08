import {test} from "vitest";
import assert from "node:assert/strict";
import {allowsNativeTab,verifyTabList,verifySelectedTab,tabSelection} from "./native-bar-tab-model";
const scope={businessId:"11111111-1111-4111-8111-111111111111",branchId:"22222222-2222-4222-8222-222222222222"},customerId="33333333-3333-4333-8333-333333333333",tabId="44444444-4444-4444-8444-444444444444",currencyCode="GHS";
const t={...scope,tabId,customerId,label:"Table 7",currencyCode,openedBy:tabId,openedAt:"2026-12-08T00:00:00.000Z",closedBy:null,closedAt:null,closeCommandId:null,closeNote:null,state:"OPEN",originalMinor:0,openMinor:0,sales:[]};
const response={...scope,tabs:[t],hasMore:false},selection=tabSelection(verifyTabList(response,scope,currencyCode).tabs[0]!);
test("online manager only, exact tab and scope",()=>{
 assert.equal(allowsNativeTab("DRINKING_SPOT","OWNER",true),true);assert.equal(allowsNativeTab("DRINKING_SPOT","POS_ATTENDANT",true),false);assert.equal(allowsNativeTab("DRINKING_SPOT","OWNER",false),false);assert.equal(allowsNativeTab("FOOD","OWNER",true),false);
 assert.equal(verifySelectedTab(selection,response,scope,currencyCode).tabId,tabId);
 assert.throws(()=>verifySelectedTab({...selection,customerId:tabId},response,scope,currencyCode));
 assert.throws(()=>verifySelectedTab({...selection,branchId:tabId},response,scope,currencyCode));
 assert.throws(()=>verifyTabList({...response,tabs:[{...t,openMinor:500}]},scope,currencyCode));
});
