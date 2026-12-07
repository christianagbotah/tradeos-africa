import {test} from "vitest";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {emptyAdvanceAccount,applyAdvanceCommand,restoreAdvanceAccount,type AdvanceCommand,type AdvanceAccount} from "../src/customer-advances.js";
const scope={businessId:randomUUID(),branchId:randomUUID(),customerId:randomUUID(),currencyCode:"GHS"};
const actorStaffId=randomUUID();
const command=(account:AdvanceAccount,kind:AdvanceCommand["kind"],amountMinor:number):AdvanceCommand=>({...scope,actorStaffId,kind,amountMinor,expectedRevision:account.revision,commandId:randomUUID(),sourceId:randomUUID(),reason:"Synthetic verified evidence"});
test("100 cedi advance remains liability until allocated or refunded",()=>{
 const a=emptyAdvanceAccount(scope),received=applyAdvanceCommand(a,command(a,"RECEIVE",10000)).account;
 assert.equal(received.balanceMinor,10000);assert.equal(received.allocatedMinor,0);
 const part=applyAdvanceCommand(received,command(received,"ALLOCATE_TO_POSTED_SALE",4000)).account;
 const refund=applyAdvanceCommand(part,command(part,"REFUND_UNUSED",2500)).account;
 assert.equal(refund.balanceMinor,3500);
 assert.equal(refund.receivedMinor,10000);assert.equal(refund.allocatedMinor,4000);assert.equal(refund.refundedMinor,2500);
 assert.deepEqual(restoreAdvanceAccount(scope,refund.events),refund);
});
test("exact retry returns original event without repeating liability movement",()=>{
 const a=emptyAdvanceAccount(scope),c=command(a,"RECEIVE",10000),b=applyAdvanceCommand(a,c).account;
 const next=applyAdvanceCommand(b,command(b,"ALLOCATE_TO_POSTED_SALE",4000)).account;
 const replay=applyAdvanceCommand(next,c);
 assert.equal(replay.replayed,true);assert.equal(replay.account.balanceMinor,6000);assert.equal(replay.event.balanceAfterMinor,10000);
 assert.throws(()=>applyAdvanceCommand(next,{...c,amountMinor:11000}));
 assert.throws(()=>applyAdvanceCommand(next,{...c,actorStaffId:randomUUID()}));
 assert.throws(()=>applyAdvanceCommand(next,{...command(next,"RECEIVE",10000),sourceId:c.sourceId}));
});
test("refuses insufficient balance, stale revisions, foreign scope and bad amounts",()=>{
 const a=emptyAdvanceAccount(scope),b=applyAdvanceCommand(a,command(a,"RECEIVE",10000)).account;
 for(const kind of ["REFUND_UNUSED","ALLOCATE_TO_POSTED_SALE"] as const)assert.throws(()=>applyAdvanceCommand(b,command(b,kind,10001)));
 for(const change of [{businessId:randomUUID()},{branchId:randomUUID()},{customerId:randomUUID()},{currencyCode:"USD"},{expectedRevision:0},{amountMinor:NaN},{amountMinor:0},{amountMinor:1.5},{amountMinor:-1}])
 assert.throws(()=>applyAdvanceCommand(b,{...command(b,"RECEIVE",100),...change}));
});
test("rejects tampered history, aggregate and unsafe cumulative totals",()=>{
 const a=emptyAdvanceAccount(scope),b=applyAdvanceCommand(a,command(a,"RECEIVE",10000)).account;
 assert.throws(()=>restoreAdvanceAccount(scope,[{...b.events[0]!,balanceAfterMinor:9999}]));
 assert.throws(()=>applyAdvanceCommand({...b,balanceMinor:10001},command(b,"RECEIVE",100)));
 const large=applyAdvanceCommand(a,command(a,"RECEIVE",Number.MAX_SAFE_INTEGER)).account;
 assert.throws(()=>applyAdvanceCommand(large,command(large,"RECEIVE",1)));
});
