import type {SalonActor} from "./salon-workspace-model";
export type AdvanceScope={businessId:string;branchId:string;customerId:string;currencyCode:string};
export type ReceiptRequest={customerId:string;moneyAccountId:string;commandId:string;expectedRevision:number;amountMinor:number;note:string;cashReceived:true};
export type AllocationRequest={customerId:string;saleId:string;commandId:string;expectedRevision:number;amountMinor:number;note:string};
export type RefundRequest={refundKind:"REQUEST";customerId:string;moneyAccountId:string;commandId:string;expectedAdvanceRevision:number;amountMinor:number;note:string};
export type RefundDecisionRequest={refundKind:"DECISION";customerId:string;refundId:string;moneyAccountId:string;amountMinor:number;commandId:string;expectedRevision:number;action:"APPROVE"|"REJECT"|"CANCEL"|"PAY";note:string;expectedAdvanceRevision?:number;cashHandedOver?:true};
export type AdvanceRequest=ReceiptRequest|AllocationRequest|RefundRequest|RefundDecisionRequest;
export type RefundView=AdvanceScope&{refundId:string;requesterStaffId:string;moneyAccountId:string;commandId:string;amountMinor:number;note:string;expectedAdvanceRevision:number;requestedAt:string;revision:number;state:"REQUESTED"|"APPROVE"|"REJECT"|"CANCEL"|"PAY";lastActorStaffId:string|null};
export type OpenObligation={obligationId:string;saleId:string;openMinor:number;issuedAt:string};
export type Receipt=AdvanceScope&{sourceId:string;actorStaffId:string;moneyAccountId:string;commandId:string;expectedRevision:number;revision:number;kind:"RECEIVE";amountMinor:number;liabilityDeltaMinor:number;balanceAfterMinor:number;reason:string;method:"CASH";evidence:"MANUAL_CASH_ATTESTATION";salesRevenueMinor:0;occurredAt:string};
export type Allocation=AdvanceScope&{sourceId:string;actorStaffId:string;commandId:string;expectedRevision:number;revision:number;kind:"ALLOCATE_TO_POSTED_SALE";amountMinor:number;liabilityDeltaMinor:number;balanceAfterMinor:number;reason:string;saleId:string;obligationId:string;occurredAt:string;cashMovementMinor:0;salesRevenueMinor:0};
export type RefundMovement=AdvanceScope&{sourceId:string;actorStaffId:string;moneyAccountId:string;commandId:string;expectedRevision:number;revision:number;kind:"REFUND_UNUSED";amountMinor:number;liabilityDeltaMinor:number;balanceAfterMinor:number;reason:string;method:"CASH";cashMovementMinor:number;salesRevenueMinor:0;evidence:"MANUAL_CASH_HANDOVER";occurredAt:string};
export type AdvanceSummary=AdvanceScope&{revision:number;balanceMinor:number;receivedMinor:number;allocatedMinor:number;refundedMinor:number;reservedMinor:number;availableMinor:number;receipts:Receipt[];movements:(Receipt|Allocation|RefundMovement)[];hasOlderReceipts:boolean};
const id=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const integer=(v:unknown,max=Number.MAX_SAFE_INTEGER):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0&&v<=max;
const record=(v:unknown):v is Record<string,unknown>=>Boolean(v&&typeof v==="object"&&!Array.isArray(v));
const note=(v:unknown):v is string=>typeof v==="string"&&v.trim()===v&&v.length>0&&v.length<=500&&!/[\u0000-\u001f\u007f]/.test(v);
const sameScope=(v:Record<string,unknown>,s:AdvanceScope)=>v.businessId===s.businessId&&v.branchId===s.branchId&&v.customerId===s.customerId&&v.currencyCode===s.currencyCode;
export function advanceRecoveryKey(accountId:string,a:SalonActor){return "tradeos.customer.advance.pending.v1:"+JSON.stringify([accountId,a.businessId,a.branchId,a.staffId,a.clientId,a.role]);}
export function decodeAdvanceRequest(raw:string|null,key:string):AdvanceRequest|null{
 if(raw===null)return null;
 const bad=()=>{throw new Error("Unconfirmed advance recovery is invalid. Contact support before recording another movement.");};
 if(raw.length>6000)return bad();
 let v:unknown;try{v=JSON.parse(raw);}catch{return bad();}
 if(!record(v)||Object.keys(v).length!==2||v.key!==key||!record(v.request))return bad();
 const r=v.request;
 if(!id(r.customerId)||!id(r.commandId)||!integer(r.amountMinor)||r.amountMinor===0||!note(r.note))return bad();
 if(r.refundKind==="REQUEST"){
  if(Object.keys(r).length!==7||!id(r.moneyAccountId)||!integer(r.expectedAdvanceRevision,9999)||r.expectedAdvanceRevision===0)return bad();
  return r as unknown as RefundRequest;
 }
 if(r.refundKind==="DECISION"){
  if(!id(r.refundId)||!id(r.moneyAccountId)||!integer(r.expectedRevision,1)||typeof r.action!=="string"||!["APPROVE","REJECT","CANCEL","PAY"].includes(r.action))return bad();
  if(r.action==="PAY"){if(Object.keys(r).length!==11||r.cashHandedOver!==true||!integer(r.expectedAdvanceRevision,9999)||r.expectedAdvanceRevision===0)return bad();}
  else if(Object.keys(r).length!==9||r.cashHandedOver!==undefined||r.expectedAdvanceRevision!==undefined)return bad();
  return r as unknown as RefundDecisionRequest;
 }
 if(!integer(r.expectedRevision,9999))return bad();
 if(Object.keys(r).length===7&&id(r.moneyAccountId)&&r.cashReceived===true)return r as unknown as ReceiptRequest;
 if(Object.keys(r).length===6&&id(r.saleId))return r as unknown as AllocationRequest;
 return bad();
}
export function saveAdvanceRequest(storage:Pick<Storage,"getItem"|"setItem">,key:string,request:AdvanceRequest){
 const raw=JSON.stringify({key,request});decodeAdvanceRequest(raw,key);
 const prior=storage.getItem(key);if(prior!==null&&prior!==raw)throw new Error("Another cash receipt is awaiting confirmation.");
 storage.setItem(key,raw);if(storage.getItem(key)!==raw)throw new Error("Receipt recovery could not be saved.");
}
export function clearAdvanceRequest(storage:Pick<Storage,"getItem"|"removeItem">,key:string,request:AdvanceRequest){
 if(storage.getItem(key)!==JSON.stringify({key,request}))throw new Error("Receipt recovery changed before confirmation.");
 storage.removeItem(key);if(storage.getItem(key)!==null)throw new Error("Receipt recovery could not be cleared.");
}
export function verifiedReceipt(v:unknown,s:AdvanceScope):Receipt{
 if(!record(v)||!sameScope(v,s)||!id(v.sourceId)||!id(v.actorStaffId)||!id(v.moneyAccountId)||!id(v.commandId)||!integer(v.expectedRevision,9999)||v.revision!==v.expectedRevision+1||
 v.kind!=="RECEIVE"||!integer(v.amountMinor)||v.amountMinor===0||v.liabilityDeltaMinor!==v.amountMinor||!integer(v.balanceAfterMinor)||v.balanceAfterMinor<v.amountMinor||
 !note(v.reason)||v.method!=="CASH"||v.evidence!=="MANUAL_CASH_ATTESTATION"||v.salesRevenueMinor!==0||typeof v.occurredAt!=="string"||!Number.isFinite(Date.parse(v.occurredAt)))throw new Error("Cash receipt could not be verified.");
 return v as unknown as Receipt;
}
export function confirmAdvanceReceipt(value:unknown,r:ReceiptRequest,a:SalonActor,currencyCode:string){
 if(!record(value)||typeof value.replayed!=="boolean")throw new Error("Receipt confirmation unavailable.");
 const receipt=verifiedReceipt(value.receipt,{businessId:a.businessId,branchId:a.branchId,customerId:r.customerId,currencyCode});
 if(receipt.actorStaffId!==a.staffId||receipt.moneyAccountId!==r.moneyAccountId||receipt.commandId!==r.commandId||receipt.expectedRevision!==r.expectedRevision||receipt.amountMinor!==r.amountMinor||receipt.reason!==r.note)throw new Error("Receipt confirmation differs from original request.");
 return {receipt,replayed:value.replayed};
}
export function verifiedAllocation(v:unknown,s:AdvanceScope):Allocation{
 if(!record(v)||!sameScope(v,s)||!id(v.sourceId)||!id(v.actorStaffId)||!id(v.commandId)||!id(v.saleId)||!id(v.obligationId)||!integer(v.expectedRevision,9999)||v.revision!==v.expectedRevision+1||
 v.kind!=="ALLOCATE_TO_POSTED_SALE"||!integer(v.amountMinor)||v.amountMinor===0||v.liabilityDeltaMinor!==-v.amountMinor||!integer(v.balanceAfterMinor)||
 !note(v.reason)||v.cashMovementMinor!==0||v.salesRevenueMinor!==0||typeof v.occurredAt!=="string"||!Number.isFinite(Date.parse(v.occurredAt)))throw new Error("Advance allocation could not be verified.");
 return v as unknown as Allocation;
}
export function verifiedRefundMovement(v:unknown,s:AdvanceScope):RefundMovement{
 if(!record(v)||!sameScope(v,s)||!id(v.sourceId)||!id(v.actorStaffId)||!id(v.moneyAccountId)||!id(v.commandId)||!integer(v.expectedRevision,9999)||v.revision!==v.expectedRevision+1||
 v.kind!=="REFUND_UNUSED"||!integer(v.amountMinor)||v.amountMinor===0||v.liabilityDeltaMinor!==-v.amountMinor||!integer(v.balanceAfterMinor)||!note(v.reason)||v.method!=="CASH"||v.evidence!=="MANUAL_CASH_HANDOVER"||v.cashMovementMinor!==-v.amountMinor||v.salesRevenueMinor!==0||typeof v.occurredAt!=="string"||!Number.isFinite(Date.parse(v.occurredAt)))throw new Error("Refund payment could not be verified.");
 return v as unknown as RefundMovement;
}
export function verifiedAdvanceSummary(value:unknown,s:AdvanceScope):AdvanceSummary{
 if(!record(value)||!sameScope(value,s)||!integer(value.revision,10000)||!integer(value.balanceMinor)||!integer(value.receivedMinor)||!Array.isArray(value.receipts))throw new Error("Advance liability could not be verified.");
 const allocated=value.allocatedMinor===undefined?0:value.allocatedMinor;
 const refunded=value.refundedMinor===undefined?0:value.refundedMinor,reserved=value.reservedMinor===undefined?0:value.reservedMinor,available=value.availableMinor===undefined?value.balanceMinor:value.availableMinor;
 const rows=value.movements===undefined?value.receipts:value.movements;
 if(!integer(allocated)||!integer(refunded)||!integer(reserved)||!integer(available)||value.receivedMinor-allocated-refunded!==value.balanceMinor||value.balanceMinor-reserved!==available||!Array.isArray(rows)||rows.length!==Math.min(value.revision,100)||value.hasOlderReceipts!==(value.revision>100)||value.receipts.length>100)throw new Error("Advance liability could not be verified.");
 let balance=value.balanceMinor,revision=value.revision,received=value.receivedMinor,remainingAllocated=allocated,remainingRefunded=refunded;
 const seen=new Set<string>(),movements:(Receipt|Allocation|RefundMovement)[]=[];
 for(const row of rows){
  const r=record(row)&&row.kind==="ALLOCATE_TO_POSTED_SALE"?verifiedAllocation(row,s):record(row)&&row.kind==="REFUND_UNUSED"?verifiedRefundMovement(row,s):verifiedReceipt(row,s);
  if(r.revision!==revision||r.balanceAfterMinor!==balance||seen.has(r.sourceId))throw new Error("Advance history does not reconcile.");
  seen.add(r.sourceId);balance-=r.liabilityDeltaMinor;revision--;
  if(r.kind==="RECEIVE")received-=r.amountMinor;else if(r.kind==="ALLOCATE_TO_POSTED_SALE")remainingAllocated-=r.amountMinor;else remainingRefunded-=r.amountMinor;
  if(!integer(balance)||!integer(received)||!integer(remainingAllocated)||!integer(remainingRefunded))throw new Error("Advance history does not reconcile.");
  movements.push(r);
 }
 if(revision===0&&(balance!==0||received!==0||remainingAllocated!==0||remainingRefunded!==0))throw new Error("Advance balance does not match movements.");
 const receipts=value.receipts.map(r=>verifiedReceipt(r,s));
 const visibleReceipts=movements.filter((r):r is Receipt=>r.kind==="RECEIVE");
 if(receipts.length<visibleReceipts.length||visibleReceipts.some((r,i)=>JSON.stringify(r)!==JSON.stringify(receipts[i]))||(revision===0&&receipts.length!==visibleReceipts.length))throw new Error("Receipt list does not match movement history.");
 return {...value,allocatedMinor:allocated,refundedMinor:refunded,reservedMinor:reserved,availableMinor:available,movements,receipts} as unknown as AdvanceSummary;
}

export function verifiedOpenObligations(value:unknown,s:AdvanceScope):OpenObligation[]{
 if(!record(value)||!sameScope(value,s)||!Array.isArray(value.items)||value.items.length>500)throw new Error("Open sale obligations could not be verified.");
 const seen=new Set<string>(),sales=new Set<string>();
 for(const r of value.items){
  if(!record(r)||!id(r.obligationId)||!id(r.saleId)||seen.has(r.obligationId)||sales.has(r.saleId)||!integer(r.openMinor)||r.openMinor===0||typeof r.issuedAt!=="string"||!Number.isFinite(Date.parse(r.issuedAt)))throw new Error("Invalid open sale obligation.");
  seen.add(r.obligationId);sales.add(r.saleId);
 }
 return value.items as OpenObligation[];
}
export function confirmAdvanceAllocation(value:unknown,r:AllocationRequest,a:SalonActor,currencyCode:string){
 if(!record(value)||typeof value.replayed!=="boolean")throw new Error("Allocation confirmation unavailable.");
 const allocation=verifiedAllocation(value.allocation,{businessId:a.businessId,branchId:a.branchId,customerId:r.customerId,currencyCode});
 if(allocation.actorStaffId!==a.staffId||allocation.saleId!==r.saleId||allocation.commandId!==r.commandId||allocation.expectedRevision!==r.expectedRevision||allocation.amountMinor!==r.amountMinor||allocation.reason!==r.note)throw new Error("Allocation confirmation differs from original request.");
 return {allocation,replayed:value.replayed};
}

export function verifiedRefundView(v:unknown,s:AdvanceScope):RefundView{
 if(!record(v)||!sameScope(v,s)||!id(v.refundId)||!id(v.requesterStaffId)||!id(v.moneyAccountId)||!id(v.commandId)||!integer(v.amountMinor)||v.amountMinor===0||!note(v.note)||!integer(v.expectedAdvanceRevision,9999)||v.expectedAdvanceRevision===0||typeof v.requestedAt!=="string"||!Number.isFinite(Date.parse(v.requestedAt))||!integer(v.revision,2)||
 !((v.state==="REQUESTED"&&v.revision===0&&v.lastActorStaffId===null)||(v.state==="APPROVE"&&v.revision===1&&id(v.lastActorStaffId)&&v.lastActorStaffId!==v.requesterStaffId)||(v.state==="PAY"&&v.revision===2&&id(v.lastActorStaffId))||(["REJECT","CANCEL"].includes(String(v.state))&&v.revision>0&&id(v.lastActorStaffId))))throw new Error("Refund request could not be verified.");
 return v as unknown as RefundView;
}
export function verifiedRefundList(value:unknown,s:AdvanceScope){
 if(!record(value)||!sameScope(value,s)||!integer(value.reservedMinor)||typeof value.hasMore!=="boolean"||!Array.isArray(value.items)||value.items.length>100)throw new Error("Refund list unavailable.");
 const items=value.items.map(r=>verifiedRefundView(r,s)),ids=new Set(items.map(r=>r.refundId));
 const active=items.filter(r=>r.state==="REQUESTED"||r.state==="APPROVE");
 if(ids.size!==items.length||active.length>1||active.reduce((sum,r)=>sum+r.amountMinor,0)!==value.reservedMinor)throw new Error("Refund reservations do not reconcile.");
 return {items,reservedMinor:value.reservedMinor,hasMore:value.hasMore};
}
export function refundActionAllowed(r:RefundView,actorStaffId:string,action:RefundDecisionRequest["action"]){
 if(r.state==="REQUESTED")return action==="CANCEL"?actorStaffId===r.requesterStaffId:(action==="APPROVE"||action==="REJECT")&&actorStaffId!==r.requesterStaffId;
 if(r.state==="APPROVE")return action==="PAY"?actorStaffId!==r.lastActorStaffId:action==="CANCEL"?actorStaffId===r.requesterStaffId:action==="REJECT"&&actorStaffId!==r.requesterStaffId;
 return false;
}
export function confirmRefundResponse(value:unknown,r:RefundRequest|RefundDecisionRequest,a:SalonActor,currencyCode:string){
 if(!record(value)||typeof value.replayed!=="boolean")throw new Error("Refund confirmation unavailable.");
 const s={businessId:a.businessId,branchId:a.branchId,customerId:r.customerId,currencyCode};
 const refund=verifiedRefundView(value.refund,s);
 if(refund.moneyAccountId!==r.moneyAccountId||refund.amountMinor!==r.amountMinor)throw new Error("Refund amount or cash account differs.");
 if(r.refundKind==="REQUEST"){
  if(refund.requesterStaffId!==a.staffId||refund.commandId!==r.commandId||refund.expectedAdvanceRevision!==r.expectedAdvanceRevision||refund.note!==r.note||(!value.replayed&&refund.state!=="REQUESTED"))throw new Error("Refund request confirmation differs.");
 }else{
  const d=value.decision;
  if(refund.refundId!==r.refundId||!record(d)||!id(d.eventId)||d.refundId!==r.refundId||d.actorStaffId!==a.staffId||d.commandId!==r.commandId||d.revision!==r.expectedRevision+1||d.action!==r.action||d.note!==r.note||refund.revision<r.expectedRevision+1||(!value.replayed&&refund.state!==r.action))throw new Error("Refund decision confirmation differs.");
  if(r.action==="PAY"){
   const p=verifiedRefundMovement(value.payment,s);
   if(p.actorStaffId!==a.staffId||p.moneyAccountId!==r.moneyAccountId||p.amountMinor!==r.amountMinor||p.commandId!==r.commandId||p.expectedRevision!==r.expectedAdvanceRevision||p.reason!==r.note)throw new Error("Refund handover evidence differs.");
  }
 }
 return {refund,replayed:value.replayed};
}
