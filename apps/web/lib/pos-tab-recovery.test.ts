import {test} from "vitest";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {tabCheckoutKey,readTabCheckout,saveTabCheckout,clearTabCheckout,confirmTabCheckout} from "./pos-tab-recovery";
const scope={businessId:randomUUID(),branchId:randomUUID(),clientId:randomUUID(),staffId:randomUUID(),role:"OWNER"};
const tabId=randomUUID(),m={businessId:scope.businessId,branchId:scope.branchId,clientId:scope.clientId,clientMutationId:randomUUID(),mutationType:"SALE_CREATE",occurredAt:new Date().toISOString(),payload:{barTabId:tabId,customerId:randomUUID(),paymentMethod:"CUSTOMER_CREDIT",lines:[{itemId:randomUUID(),saleUnitCode:"bottle",quantity:1,expectedUnitPriceMinor:500}]}};
const makeStore=()=>{const map=new Map<string,string>();return {getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>{map.set(k,v);},removeItem:(k:string)=>{map.delete(k);}};};
test("exact original request survives reload and cannot be overwritten",()=>{
 const storage=makeStore();saveTabCheckout(storage,scope,m);assert.deepEqual(readTabCheckout(storage,scope),m);assert.throws(()=>saveTabCheckout(storage,scope,{...m,clientMutationId:randomUUID()}));assert.equal(readTabCheckout(storage,{...scope,branchId:randomUUID()}),null);clearTabCheckout(storage,scope,m);assert.equal(readTabCheckout(storage,scope),null);
 storage.setItem(tabCheckoutKey(scope),"{");assert.throws(()=>readTabCheckout(storage,scope));
});
test("requires matching canonical sale acknowledgement",()=>{
 const r={mutationResults:[{clientMutationId:m.clientMutationId,status:"APPLIED",result:{saleId:randomUUID(),barTabId:tabId,status:"COMPLETED",totalMinor:500}}]};
 assert.equal(confirmTabCheckout(r,m).status,"APPLIED");assert.throws(()=>confirmTabCheckout({...r,mutationResults:[{...r.mutationResults[0],clientMutationId:randomUUID()}]},m));
 assert.throws(()=>confirmTabCheckout({mutationResults:[{...r.mutationResults[0],result:{...r.mutationResults[0]!.result,barTabId:randomUUID()}}]},m));assert.throws(()=>confirmTabCheckout({mutationResults:[{clientMutationId:m.clientMutationId,status:"RECEIVED"}]},m));
});
