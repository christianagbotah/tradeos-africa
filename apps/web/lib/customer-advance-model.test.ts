import {test} from "vitest";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {advanceRecoveryKey,decodeAdvanceRequest,saveAdvanceRequest,clearAdvanceRequest,confirmAdvanceReceipt,confirmAdvanceAllocation,verifiedOpenObligations,verifiedAdvanceSummary,type ReceiptRequest,type AllocationRequest} from "./customer-advance-model";
const actor={businessId:randomUUID(),branchId:randomUUID(),staffId:randomUUID(),clientId:randomUUID(),role:"OWNER"};
const scope={businessId:actor.businessId,branchId:actor.branchId,customerId:randomUUID(),currencyCode:"GHS"};
const r:ReceiptRequest={customerId:scope.customerId,moneyAccountId:randomUUID(),commandId:randomUUID(),expectedRevision:0,amountMinor:10000,note:"Cash for later pickup",cashReceived:true};
const receipt={...scope,sourceId:randomUUID(),actorStaffId:actor.staffId,moneyAccountId:r.moneyAccountId,commandId:r.commandId,expectedRevision:0,revision:1,kind:"RECEIVE",amountMinor:10000,liabilityDeltaMinor:10000,balanceAfterMinor:10000,reason:r.note,method:"CASH",evidence:"MANUAL_CASH_ATTESTATION",salesRevenueMinor:0,occurredAt:"2026-12-07T10:00:00.000Z"};
test("verifies receipt identity and rejects sale revenue or wrong customer",()=>{
 assert.equal(confirmAdvanceReceipt({receipt,replayed:true},r,actor,"GHS").receipt.amountMinor,10000);
 for(const change of [{salesRevenueMinor:10000},{customerId:randomUUID()},{amountMinor:9999},{actorStaffId:randomUUID()},{moneyAccountId:randomUUID()}])assert.throws(()=>confirmAdvanceReceipt({receipt:{...receipt,...change},replayed:false},r,actor,"GHS"));
});
test("preserves exact request across reload and refuses replacement",()=>{
 const key=advanceRecoveryKey("account",actor),map=new Map<string,string>(),storage={getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>{map.set(k,v);},removeItem:(k:string)=>{map.delete(k);}};
 saveAdvanceRequest(storage,key,r);assert.deepEqual(decodeAdvanceRequest(storage.getItem(key),key),r);
 assert.throws(()=>saveAdvanceRequest(storage,key,{...r,commandId:randomUUID()}));
 assert.throws(()=>decodeAdvanceRequest(storage.getItem(key),advanceRecoveryKey("other",actor)));
 clearAdvanceRequest(storage,key,r);assert.equal(storage.getItem(key),null);
});
test("reconciles newest-first receipt history to current liability",()=>{
 const next={...receipt,sourceId:randomUUID(),commandId:randomUUID(),expectedRevision:1,revision:2,amountMinor:2500,liabilityDeltaMinor:2500,balanceAfterMinor:12500};
 const s={...scope,revision:2,balanceMinor:12500,receivedMinor:12500,receipts:[next,receipt],hasOlderReceipts:false};
 assert.equal(verifiedAdvanceSummary(s,scope).balanceMinor,12500);
 assert.throws(()=>verifiedAdvanceSummary({...s,balanceMinor:12501},scope));
 assert.throws(()=>verifiedAdvanceSummary({...s,receipts:[next,next]},scope));
 assert.throws(()=>verifiedAdvanceSummary({...s,branchId:randomUUID()},scope));
 assert.throws(()=>verifiedAdvanceSummary({...s,receipts:[next]},scope));
});

test("reconciles allocation as a non-cash reduction, not another receipt",()=>{
 const allocation={...scope,sourceId:randomUUID(),actorStaffId:actor.staffId,commandId:randomUUID(),expectedRevision:1,revision:2,kind:"ALLOCATE_TO_POSTED_SALE",amountMinor:4000,liabilityDeltaMinor:-4000,balanceAfterMinor:6000,reason:"Apply to posted sale",saleId:randomUUID(),obligationId:randomUUID(),occurredAt:"2026-12-07T11:00:00.000Z",cashMovementMinor:0,salesRevenueMinor:0};
 const s={...scope,revision:2,balanceMinor:6000,receivedMinor:10000,allocatedMinor:4000,receipts:[receipt],movements:[allocation,receipt],hasOlderReceipts:false};
 assert.equal(verifiedAdvanceSummary(s,scope).balanceMinor,6000);
 assert.throws(()=>verifiedAdvanceSummary({...s,allocatedMinor:3999},scope));
 assert.throws(()=>verifiedAdvanceSummary({...s,movements:[{...allocation,cashMovementMinor:4000},receipt]},scope));
 assert.throws(()=>verifiedAdvanceSummary({...s,movements:[{...allocation,saleId:"bad"},receipt]},scope));
});

test("preserves exact allocation request and verifies scoped outstanding sales",()=>{
 const allocation:AllocationRequest={customerId:scope.customerId,saleId:randomUUID(),commandId:randomUUID(),expectedRevision:1,amountMinor:4000,note:"Apply to posted sale"};
 const debt={obligationId:randomUUID(),saleId:allocation.saleId,openMinor:6000,issuedAt:"2026-12-07T11:00:00.000Z"};
 assert.equal(verifiedOpenObligations({...scope,items:[debt]},scope)[0]?.openMinor,6000);
 assert.throws(()=>verifiedOpenObligations({...scope,items:[debt,debt]},scope));
 const key=advanceRecoveryKey("account",actor),map=new Map<string,string>(),storage={getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>{map.set(k,v);},removeItem:(k:string)=>{map.delete(k);}};
 saveAdvanceRequest(storage,key,allocation);assert.deepEqual(decodeAdvanceRequest(storage.getItem(key),key),allocation);
 assert.throws(()=>saveAdvanceRequest(storage,key,r));
 const event={...scope,sourceId:randomUUID(),actorStaffId:actor.staffId,commandId:allocation.commandId,expectedRevision:1,revision:2,kind:"ALLOCATE_TO_POSTED_SALE",amountMinor:4000,liabilityDeltaMinor:-4000,balanceAfterMinor:6000,reason:allocation.note,saleId:allocation.saleId,obligationId:debt.obligationId,occurredAt:debt.issuedAt,cashMovementMinor:0,salesRevenueMinor:0};
 assert.equal(confirmAdvanceAllocation({allocation:event,replayed:true},allocation,actor,"GHS").allocation.balanceAfterMinor,6000);
 assert.throws(()=>confirmAdvanceAllocation({allocation:{...event,saleId:randomUUID()},replayed:false},allocation,actor,"GHS"));
 clearAdvanceRequest(storage,key,allocation);
});
