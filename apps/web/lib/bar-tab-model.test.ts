import {test} from "vitest";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {verifyTabList,verifyCandidates,tabKey,decodeTabCommand,saveTabCommand,clearTabCommand,confirmTabCommand,type Command} from "./bar-tab-model";
const actor={businessId:randomUUID(),branchId:randomUUID(),staffId:randomUUID(),clientId:randomUUID(),role:"OWNER"},currency="GHS",scope={businessId:actor.businessId,branchId:actor.branchId};
const open:Command={kind:"OPEN",tabId:randomUUID(),customerId:randomUUID(),label:"Table A"};
const tab={...scope,tabId:open.tabId,customerId:open.customerId,label:open.label,currencyCode:currency,openedBy:actor.staffId,openedAt:"2026-12-07T10:00:00.000Z",closedBy:null,closedAt:null,closeCommandId:null,closeNote:null,state:"OPEN",originalMinor:0,openMinor:0,sales:[]};
const link:Command={kind:"LINK",tabId:open.tabId,saleId:randomUUID(),commandId:randomUUID()};
const sale={saleId:link.saleId,commandId:link.commandId,obligationId:randomUUID(),actorStaffId:actor.staffId,linkedAt:"2026-12-07T10:05:00.000Z",originalMinor:1000,openMinor:600};
const linked={...tab,sales:[sale],originalMinor:1000,openMinor:600};
test("reconciles linked canonical obligations and rejects duplicate or foreign evidence",()=>{
 assert.equal(verifyTabList({...scope,tabs:[linked],hasMore:false},scope,currency).tabs[0]?.openMinor,600);
 for(const patch of [{openMinor:601},{branchId:randomUUID()},{sales:[sale,sale]}])assert.throws(()=>verifyTabList({...scope,tabs:[{...linked,...patch}],hasMore:false},scope,currency));
 const candidate={saleId:link.saleId,originalMinor:1000,openMinor:600,completedAt:sale.linkedAt};
 assert.equal(verifyCandidates({...scope,tabId:open.tabId,items:[candidate]},scope,open.tabId).length,1);
 assert.throws(()=>verifyCandidates({...scope,tabId:open.tabId,items:[candidate,candidate]},scope,open.tabId));
});
test("exact command recovery and closed tab evidence",()=>{
 const key=tabKey("account",actor),map=new Map<string,string>(),storage={getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>{map.set(k,v);},removeItem:(k:string)=>{map.delete(k);}};
 saveTabCommand(storage,key,open);assert.deepEqual(decodeTabCommand(storage.getItem(key),key),open);assert.throws(()=>saveTabCommand(storage,key,link));
 assert.equal(confirmTabCommand({tab,replayed:false},open,actor,currency).tab.tabId,open.tabId);clearTabCommand(storage,key,open);
 assert.equal(confirmTabCommand({tab:linked,replayed:true,saleId:link.saleId,commandId:link.commandId},link,actor,currency).tab.openMinor,600);
 assert.throws(()=>confirmTabCommand({tab:linked,replayed:true,saleId:randomUUID(),commandId:link.commandId},link,actor,currency));
 const close:Command={kind:"CLOSE",tabId:open.tabId,commandId:randomUUID(),note:"Settled"};
 const closed={...linked,state:"CLOSED",closedBy:actor.staffId,closedAt:"2026-12-07T11:00:00.000Z",closeCommandId:close.commandId,closeNote:close.note,openMinor:0,sales:[{...sale,openMinor:0}]};
 assert.equal(confirmTabCommand({tab:closed,replayed:false},close,actor,currency).tab.state,"CLOSED");
});
