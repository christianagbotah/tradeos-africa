/**
 * Dispatch assignment policy only. Inputs are trusted server projections, never
 * raw client assertions. Persistence must lock the delivery order and rider,
 * enforce one active offer/assignment per rider, and commit the event atomically.
 * No pickup conversion, address disclosure, GPS, handover, collection or ledger.
 */
export type DispatchScope={businessId:string;branchId:string};
export type DispatchActor=
 | {role:"OWNER";userId:string;scope:DispatchScope}
 | {role:"RIDER";userId:string;riderId:string;scope:DispatchScope}
 | {role:"SYSTEM";scope:DispatchScope};
export type DispatchState="READY"|"OFFERED"|"ACCEPTED"|"CANCELLED";
export type DispatchOrderEvidence={
 scope:DispatchScope;orderId:string;fulfillment:"DELIVERY";orderRevision:number;
 customerConfirmed:boolean;merchantConfirmed:boolean;stockOrCapacityVerified:boolean;
 deliveryQuoteConfirmed:boolean;cancelled:boolean;
};
export type DispatchRiderEvidence={
 scope:DispatchScope;riderId:string;vehicleType:string;eligible:boolean;enabled:boolean;
 availability:"AVAILABLE"|"UNAVAILABLE"|"OFF_DUTY";availableUntilMs:number|null;
 hasOtherActiveAssignment:boolean;coverageVerified:boolean;capacityVerified:boolean;
};
export type DispatchAssignment={
 scope:DispatchScope;orderId:string;orderRevision:number;revision:number;
 state:DispatchState;riderId:string|null;offerExpiresAtMs:number|null;updatedAtMs:number;
};
export type DispatchCommand=
 | {kind:"OFFER";expectedRevision:number;rider:DispatchRiderEvidence}
 | {kind:"ACCEPT";expectedRevision:number;rider:DispatchRiderEvidence}
 | {kind:"DECLINE";expectedRevision:number}
 | {kind:"EXPIRE";expectedRevision:number}
 | {kind:"WITHDRAW";expectedRevision:number}
 | {kind:"CANCEL";expectedRevision:number};
export type DispatchEvent={
 kind:DispatchCommand["kind"];orderId:string;revision:number;riderId:string|null;
 actorRole:DispatchActor["role"];actorUserId:string|null;occurredAtMs:number;
};
export class DispatchPolicyError extends Error{
 constructor(readonly code:string,message:string){super(message);}
}
function deny(code:string,message:string):never{throw new DispatchPolicyError(code,message);}
function validId(s:unknown):s is string{return typeof s==="string"&&s.length>0&&s.length<=128&&s.trim()===s&&!/[\u0000-\u001f\u007f]/.test(s);}
function sameScope(a:DispatchScope,b:DispatchScope){return validId(a?.businessId)&&validId(a?.branchId)&&a.businessId===b?.businessId&&a.branchId===b?.branchId;}
function revision(n:unknown):n is number{return typeof n==="number"&&Number.isSafeInteger(n)&&n>=1&&n<2147483647;}
function time(n:unknown):n is number{return typeof n==="number"&&Number.isSafeInteger(n)&&n>0&&n<=Number.MAX_SAFE_INTEGER-300000;}
function ready(e:DispatchOrderEvidence){
 return e.fulfillment==="DELIVERY"&&e.customerConfirmed===true&&e.merchantConfirmed===true&&e.stockOrCapacityVerified===true&&e.deliveryQuoteConfirmed===true&&e.cancelled===false;
}
function checkOrder(e:DispatchOrderEvidence){
 if(!validId(e.orderId)||!revision(e.orderRevision)||!sameScope(e.scope,e.scope)||!ready(e))deny("DISPATCH_ORDER_NOT_READY","A current, explicitly confirmed delivery order and verified capacity and quote are required.");
}
export function createDispatchAssignment(order:DispatchOrderEvidence,nowMs:number):DispatchAssignment{
 checkOrder(order);
 if(!time(nowMs))deny("DISPATCH_TIME_INVALID","Trusted server time required.");
 return {scope:{...order.scope},orderId:order.orderId,orderRevision:order.orderRevision,revision:1,state:"READY",riderId:null,offerExpiresAtMs:null,updatedAtMs:nowMs};
}
function checkActor(a:DispatchActor,s:DispatchAssignment){
 if(!sameScope(a.scope,s.scope)||!["OWNER","RIDER","SYSTEM"].includes(a.role)||(a.role!=="SYSTEM"&&!validId(a.userId))||(a.role==="RIDER"&&!validId(a.riderId)))deny("DISPATCH_FORBIDDEN","Actor is outside the dispatch scope.");
}
function checkRider(r:DispatchRiderEvidence,s:DispatchAssignment,now:number){
 if(!sameScope(r.scope,s.scope)||!validId(r.riderId))deny("DISPATCH_FORBIDDEN","Rider is outside the dispatch scope.");
 if(r.enabled!==true||r.eligible!==true||r.availability!=="AVAILABLE"||!time(r.availableUntilMs)||r.availableUntilMs<=now||r.hasOtherActiveAssignment!==false||r.coverageVerified!==true||r.capacityVerified!==true||!["BICYCLE","MOTORBIKE","TRICYCLE","CAR","VAN","TRUCK","ON_FOOT"].includes(r.vehicleType))deny("DISPATCH_RIDER_UNAVAILABLE","Rider duty, capacity, coverage and assignment availability must be verified.");
}
function validateState(s:DispatchAssignment){
 if(!revision(s.revision)||!revision(s.orderRevision)||!time(s.updatedAtMs)||!validId(s.orderId)||!sameScope(s.scope,s.scope))deny("DISPATCH_STATE_INVALID","Invalid stored assignment.");
 if(s.state==="READY"||s.state==="CANCELLED"){
  if(s.riderId!==null||s.offerExpiresAtMs!==null)deny("DISPATCH_STATE_INVALID","Inactive assignment cannot hold a rider.");
 }else if(s.state==="OFFERED"){
  if(!validId(s.riderId)||!time(s.offerExpiresAtMs)||s.offerExpiresAtMs<=s.updatedAtMs)deny("DISPATCH_STATE_INVALID","Invalid stored offer.");
 }else if(s.state==="ACCEPTED"){
  if(!validId(s.riderId)||s.offerExpiresAtMs!==null)deny("DISPATCH_STATE_INVALID","Invalid accepted assignment.");
 }else deny("DISPATCH_STATE_INVALID","Unknown dispatch state.");
}
export function transitionDispatch(input:{assignment:DispatchAssignment;order:DispatchOrderEvidence;actor:DispatchActor;command:DispatchCommand;nowMs:number}):{assignment:DispatchAssignment;event:DispatchEvent;authorizedToCollect:false;authorizedToShareLocation:false}{
 const {assignment:s,order,actor:a,command:c,nowMs:now}=input;
 validateState(s);checkActor(a,s);
 if(!time(now)||now<s.updatedAtMs)deny("DISPATCH_TIME_INVALID","Trusted monotonic server time required.");
 if(c.expectedRevision!==s.revision||s.revision>=2147483646)deny("DISPATCH_REVISION_CONFLICT","Refresh the assignment before retrying.");
 if(!sameScope(order.scope,s.scope)||order.orderId!==s.orderId)deny("DISPATCH_FORBIDDEN","Delivery order scope mismatch.");
 if(s.state==="CANCELLED")deny("DISPATCH_STATE_CONFLICT","Cancelled dispatch is terminal.");
 const owner=()=>{if(a.role!=="OWNER")deny("DISPATCH_FORBIDDEN","Owner authorization required.");};
 const assignedRider=()=>{if(a.role!=="RIDER"||a.riderId!==s.riderId)deny("DISPATCH_FORBIDDEN","Only the offered rider can respond.");};
 const liveOrder=()=>{checkOrder(order);if(order.orderRevision!==s.orderRevision)deny("DISPATCH_ORDER_CHANGED","Order changed; revalidate before assigning.");};
 let state:DispatchState=s.state,riderId=s.riderId,offerExpiresAtMs=s.offerExpiresAtMs,eventRider=s.riderId;
 switch(c.kind){
 case "OFFER":
  owner();if(s.state!=="READY")deny("DISPATCH_STATE_CONFLICT","Only a ready dispatch can be offered.");
  liveOrder();checkRider(c.rider,s,now);
  state="OFFERED";riderId=c.rider.riderId;eventRider=riderId;offerExpiresAtMs=Math.min(now+300000,c.rider.availableUntilMs!);
  break;
 case "ACCEPT":
  assignedRider();if(s.state!=="OFFERED"||now>=s.offerExpiresAtMs!)deny("DISPATCH_OFFER_EXPIRED","Offer is not active.");
  liveOrder();checkRider(c.rider,s,now);
  if(c.rider.riderId!==s.riderId)deny("DISPATCH_FORBIDDEN","Rider evidence does not match offer.");
  state="ACCEPTED";offerExpiresAtMs=null;break;
 case "DECLINE":
  assignedRider();if(s.state!=="OFFERED"||now>=s.offerExpiresAtMs!)deny("DISPATCH_OFFER_EXPIRED","Offer is not active.");
  state="READY";riderId=null;offerExpiresAtMs=null;break;
 case "EXPIRE":
  if(a.role!=="SYSTEM")deny("DISPATCH_FORBIDDEN","Only the trusted expiry worker can expire an offer.");
  if(s.state!=="OFFERED"||now<s.offerExpiresAtMs!)deny("DISPATCH_STATE_CONFLICT","Offer has not expired.");
  state="READY";riderId=null;offerExpiresAtMs=null;break;
 case "WITHDRAW":
  owner();if(s.state!=="OFFERED")deny("DISPATCH_STATE_CONFLICT","Only an unaccepted offer may be withdrawn.");
  state="READY";riderId=null;offerExpiresAtMs=null;break;
 case "CANCEL":
  owner();if(s.state==="ACCEPTED")deny("DISPATCH_STATE_CONFLICT","Accepted work requires a separate witnessed cancellation/handover policy.");
  state="CANCELLED";riderId=null;offerExpiresAtMs=null;break;
 default:deny("DISPATCH_COMMAND_INVALID","Unknown dispatch action.");
 }
 const next:DispatchAssignment={...s,scope:{...s.scope},state,riderId,offerExpiresAtMs,revision:s.revision+1,updatedAtMs:now};
 return {assignment:next,event:{kind:c.kind,orderId:s.orderId,revision:next.revision,riderId:eventRider,actorRole:a.role,actorUserId:a.role==="SYSTEM"?null:a.userId,occurredAtMs:now},authorizedToCollect:false,authorizedToShareLocation:false};
}
