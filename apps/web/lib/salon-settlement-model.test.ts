import {test} from "vitest";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {verifyCommissionList,settlementKey,decodeSettlement,saveSettlement,clearSettlement,confirmSettlement,type Command} from "./salon-settlement-model";
const actor={businessId:randomUUID(),branchId:randomUUID(),staffId:randomUUID(),clientId:randomUUID(),role:"OWNER"},scope={businessId:actor.businessId,branchId:actor.branchId,from:"2026-12-07T00:00:00.000Z",to:"2026-12-08T00:00:00.000Z"},currency="GHS",staffId=randomUUID(),saleLineId=randomUUID(),saleId=randomUUID(),settlementId=randomUUID();
const approve:Command={kind:"APPROVE",settlementId,saleLineId,attributionRevision:1,expectedAmountMinor:2500,expectedRetainedMinor:10000,note:"Reviewed"};
const st={businessId:scope.businessId,branchId:scope.branchId,settlementId,saleLineId,saleId,attributionRevision:1,staffId,approvedBy:actor.staffId,currencyCode:currency,retainedNetMinor:10000,rateBps:2500,amountMinor:2500,note:approve.note,approvedAt:"2026-12-07T11:00:00.000Z",state:"APPROVED",decisionStaffId:null,decisionCommandId:null,moneyAccountId:null,expenseId:null,decisionNote:null,decidedAt:null};
const item={saleLineId,saleId,staffId,serviceLabel:"Haircut",completedAt:"2026-12-07T10:00:00.000Z",attributionRevision:1,rateBps:2500,currencyCode:currency,retainedNetMinor:10000,currentMinor:2500,approvedMinor:2500,paidMinor:0,overpaidMinor:0,unpaidEstimateMinor:2500,collected:true,approvalStale:false,payable:true,settlement:st};
test("checks scope, approval and exact service commission evidence",()=>{
 const v={...scope,items:[item],history:[st],hasOlderHistory:false};
 assert.equal(verifyCommissionList(v,scope,currency).items[0]?.payable,true);
 assert.throws(()=>verifyCommissionList({...v,items:[{...item,currentMinor:2499}]},scope,currency));
 assert.throws(()=>verifyCommissionList({...v,items:[{...item,settlement:{...st,approvedBy:staffId}}]},scope,currency));
});
test("recovers exact approval and payout; later return shows overpayment",()=>{
 const key=settlementKey("account",actor),map=new Map<string,string>(),storage={getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>{map.set(k,v);},removeItem:(k:string)=>{map.delete(k);}};
 saveSettlement(storage,key,approve);assert.deepEqual(decodeSettlement(storage.getItem(key),key),approve);
 assert.equal(confirmSettlement({settlement:st,replayed:true},approve,actor,currency).settlement.amountMinor,2500);
 clearSettlement(storage,key,approve);
 const payer={...actor,staffId:randomUUID()},pay:Command={kind:"PAY",settlementId,commandId:randomUUID(),moneyAccountId:randomUUID(),note:"Cash handed over",physicalConfirmed:true};
 const paid={...st,state:"PAY",decisionStaffId:payer.staffId,decisionCommandId:pay.commandId,moneyAccountId:pay.moneyAccountId,expenseId:randomUUID(),decisionNote:pay.note,decidedAt:"2026-12-07T12:00:00.000Z"};
 assert.equal(confirmSettlement({settlement:paid,replayed:true},pay,payer,currency).settlement.state,"PAY");
 assert.throws(()=>confirmSettlement({settlement:{...paid,decisionStaffId:actor.staffId},replayed:false},pay,payer,currency));
 const later={...item,retainedNetMinor:8000,currentMinor:2000,paidMinor:2500,overpaidMinor:500,unpaidEstimateMinor:0,payable:false,settlement:paid};
 assert.equal(verifyCommissionList({...scope,items:[later],history:[paid],hasOlderHistory:false},scope,currency).items[0]?.overpaidMinor,500);
});
