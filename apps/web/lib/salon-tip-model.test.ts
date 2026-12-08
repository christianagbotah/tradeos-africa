import {test} from "vitest";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {verifyTipList,tipKey,decodeTip,saveTip,clearTip,confirmTip,type Command} from "./salon-tip-model";
const actor={businessId:randomUUID(),branchId:randomUUID(),staffId:randomUUID(),clientId:randomUUID(),role:"OWNER"},scope={businessId:actor.businessId,branchId:actor.branchId},currency="GHS",worker=randomUUID();
const receive:Command={kind:"RECEIVE",bookingId:randomUUID(),moneyAccountId:randomUUID(),commandId:randomUUID(),amountMinor:1500,note:"Separate cash tip",physicalConfirmed:true};
const tip={...scope,receiptId:randomUUID(),bookingId:receive.bookingId,staffId:worker,actorStaffId:actor.staffId,moneyAccountId:receive.moneyAccountId,commandId:receive.commandId,currencyCode:currency,amountMinor:1500,note:receive.note,occurredAt:"2026-12-07T10:00:00.000Z",payoutId:null,payoutActorStaffId:null,payoutCommandId:null,payoutNote:null,paidAt:null};
const total={staffId:worker,currencyCode:currency,receivedMinor:1500,paidMinor:0,liabilityMinor:1500,salesRevenueMinor:0,expenseMinor:0};
test("all outstanding receipts reconcile to worker liability, not sales or expense",()=>{
 const v={...scope,totals:[total],receipts:[tip],hasMore:false};
 assert.equal(verifyTipList(v,scope,currency).totals[0]?.liabilityMinor,1500);
 assert.throws(()=>verifyTipList({...v,receipts:[]},scope,currency));
 assert.throws(()=>verifyTipList({...v,totals:[{...total,salesRevenueMinor:1500}]},scope,currency));
 assert.throws(()=>verifyTipList({...v,receipts:[{...tip,branchId:randomUUID()}]},scope,currency));
});
test("exact receipt and full payout recovery",()=>{
 const key=tipKey("account",actor),map=new Map<string,string>(),storage={getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>{map.set(k,v);},removeItem:(k:string)=>{map.delete(k);}};
 saveTip(storage,key,receive);assert.deepEqual(decodeTip(storage.getItem(key),key),receive);assert.throws(()=>saveTip(storage,key,{...receive,amountMinor:1600}));
 assert.equal(confirmTip({receipt:tip,replayed:false},receive,actor,currency).receipt.amountMinor,1500);clearTip(storage,key,receive);
 const pay:Command={kind:"PAY",receiptId:tip.receiptId,commandId:randomUUID(),expectedAmountMinor:1500,note:"Full cash handed over",physicalConfirmed:true};
 const paid={...tip,payoutId:randomUUID(),payoutActorStaffId:actor.staffId,payoutCommandId:pay.commandId,payoutNote:pay.note,paidAt:"2026-12-07T12:00:00.000Z"};
 saveTip(storage,key,pay);assert.equal(confirmTip({receipt:paid,replayed:true},pay,actor,currency).receipt.payoutId,paid.payoutId);
 assert.throws(()=>confirmTip({receipt:{...paid,payoutActorStaffId:worker},replayed:true},pay,actor,currency));clearTip(storage,key,pay);
 assert.equal(verifyTipList({...scope,totals:[{...total,paidMinor:1500,liabilityMinor:0}],receipts:[paid],hasMore:false},scope,currency).totals[0]?.liabilityMinor,0);
});
