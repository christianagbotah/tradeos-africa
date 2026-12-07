import {test} from "vitest";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {parseCommissionRate,earningsKey,decodeAttribution,saveAttribution,clearAttribution,confirmAttribution,validateServiceCandidates,validateEarningsReport,type PendingAttribution} from "./salon-earnings-model";
const actor={businessId:randomUUID(),branchId:randomUUID(),staffId:randomUUID(),clientId:randomUUID(),role:"OWNER"};
const scope={businessId:actor.businessId,branchId:actor.branchId,from:"2026-12-07T00:00:00.000Z",to:"2026-12-08T00:00:00.000Z"};
const p:PendingAttribution={staffId:randomUUID(),saleId:randomUUID(),request:{saleLineId:randomUUID(),bookingId:randomUUID(),commandId:randomUUID(),expectedRevision:0,rateBps:2500,reason:"Agreed rate"}};
test("converts percentage exactly and never supplies a default rate",()=>{
 assert.equal(parseCommissionRate("25.01"),2501);assert.equal(parseCommissionRate("0.01"),1);assert.equal(parseCommissionRate("100"),10000);
 for(const s of ["","NaN","-1","100.01","1.001","1e1","1,5"])assert.throws(()=>parseCommissionRate(s));
});
test("preserves exact pending assignment without overwriting or changing actor",()=>{
 const key=earningsKey("account",actor),map=new Map<string,string>(),store={getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>{map.set(k,v);},removeItem:(k:string)=>{map.delete(k);}};
 saveAttribution(store,key,p);assert.deepEqual(decodeAttribution(store.getItem(key),key),p);
 assert.throws(()=>saveAttribution(store,key,{...p,request:{...p.request,commandId:randomUUID()}}));
 assert.throws(()=>decodeAttribution(store.getItem(key),earningsKey("other",actor)));
 const response={attribution:{...p.request,...scope,staffId:p.staffId,saleId:p.saleId,actorStaffId:actor.staffId,revision:1},replayed:true};
 assert.equal(confirmAttribution(p,response,actor),true);
 assert.throws(()=>confirmAttribution(p,{...response,attribution:{...response.attribution,staffId:randomUUID()}},actor));
 clearAttribution(store,key,p);assert.equal(store.getItem(key),null);
});
test("refuses cross-scope candidates, duplicate lines and malformed revision evidence",()=>{
 const line={saleLineId:p.request.saleLineId,saleId:p.saleId,serviceLabel:"Haircut",saleCompletedAt:scope.from,currencyCode:"GHS",netMinor:10000,revision:0,bookingId:null,staffId:null,rateBps:null};
 const r={...scope,items:[line]};assert.equal(validateServiceCandidates(r,scope).length,1);
 assert.throws(()=>validateServiceCandidates({...r,branchId:randomUUID()},scope));
 assert.throws(()=>validateServiceCandidates({...r,items:[line,line]},scope));
 assert.throws(()=>validateServiceCandidates({...r,items:[{...line,revision:1}]},scope));
});
test("reconciles every displayed total against attributed lines and refuses payable claims",()=>{
 const item={attribution:{saleLineId:p.request.saleLineId,staffId:p.staffId,revision:1,rateBps:2500},estimate:{currencyCode:"GHS",retainedServiceNetMinor:8000,estimatedCommissionMinor:2000,payable:false}};
 const r={...scope,scope:"ATTRIBUTED_SERVICE_LINES_ONLY",basis:"NET_SERVICE_REVENUE_AFTER_ACCEPTED_RETURNS",payable:false,items:[item],totals:[{staffId:p.staffId,currencyCode:"GHS",serviceNetMinor:8000,estimatedCommissionMinor:2000,lineCount:1}]};
 assert.equal(validateEarningsReport(r,scope).totals[0]?.estimatedCommissionMinor,2000);
 assert.throws(()=>validateEarningsReport({...r,payable:true},scope));
 assert.throws(()=>validateEarningsReport({...r,totals:[]},scope));
 assert.throws(()=>validateEarningsReport({...r,totals:[{...r.totals[0],estimatedCommissionMinor:2001}]},scope));
 assert.throws(()=>validateEarningsReport({...r,items:[item,item]},scope));
});
