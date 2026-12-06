import type {SalonBooking,SalonBookingDraft,SalonBookingScope,SalonBookingCommand,SalonBookingState,SalonBookingEvent} from "@tradeos/contracts";
export class SalonBookingError extends Error {
  readonly code:string;
  constructor(code:string,message:string){super(message);this.code=code;}
}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function id(v:unknown):string{
  if(typeof v!=="string"||!uuid.test(v))throw new SalonBookingError("INVALID_BOOKING","Valid booking and staff identifiers are required.");
  return v.toLowerCase();
}
function text(v:unknown,max:number):string{
  if(typeof v!=="string"||!v.trim()||v.trim().length>max||/[\u0000-\u001f\u007f]/.test(v))throw new SalonBookingError("INVALID_BOOKING","Invalid appointment details.");
  return v.trim();
}
function instant(v:unknown):string {
  if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v))throw new SalonBookingError("INVALID_BOOKING","Use an explicit UTC appointment time.");
  const ms=Date.parse(v);
  if(!Number.isFinite(ms)||new Date(ms).toISOString()!==v)throw new SalonBookingError("INVALID_BOOKING","Invalid appointment time.");
  return v;
}
export function createSalonBooking(draft:SalonBookingDraft,scope:SalonBookingScope,actorStaffId:string):SalonBooking{
  const chairCode=text(draft.chairCode,32).toUpperCase();
  if(!/^[A-Z0-9]+(?:[- ][A-Z0-9]+)*$/.test(chairCode))throw new SalonBookingError("INVALID_BOOKING","Use a chair code such as CHAIR-1.");
  const startsAt=instant(draft.startsAt),endsAt=instant(draft.endsAt);
  const minutes=(Date.parse(endsAt)-Date.parse(startsAt))/60000;
  if(!Number.isInteger(minutes)||minutes<5||minutes>720)throw new SalonBookingError("INVALID_BOOKING","Appointment duration must be 5–720 whole minutes.");
  return {bookingId:id(draft.bookingId),businessId:id(scope.businessId),branchId:id(scope.branchId),
    staffId:id(draft.staffId),createdByStaffId:id(actorStaffId),chairCode,serviceLabel:text(draft.serviceLabel,160),
    startsAt,endsAt,state:"BOOKED",revision:0,events:[]};
}
export function sameSalonDraft(a:SalonBooking,b:SalonBooking):boolean{
  return a.bookingId===b.bookingId&&a.businessId===b.businessId&&a.branchId===b.branchId&&
    a.staffId===b.staffId&&a.createdByStaffId===b.createdByStaffId&&a.chairCode===b.chairCode&&
    a.serviceLabel===b.serviceLabel&&a.startsAt===b.startsAt&&a.endsAt===b.endsAt;
}
export function applySalonBookingCommand(booking:SalonBooking,command:SalonBookingCommand){
  if(booking.businessId!==command.businessId||booking.branchId!==command.branchId)throw new SalonBookingError("SCOPE_MISMATCH","Appointment belongs to another branch.");
  const commandId=id(command.commandId),actorStaffId=id(command.actorStaffId);
  const reason=command.reason===undefined?null:text(command.reason,500);
  if(!Number.isSafeInteger(command.expectedRevision)||command.expectedRevision<0)throw new SalonBookingError("REVISION_CONFLICT","Invalid appointment revision.");
  const existing=booking.events.find(e=>e.commandId===commandId);
  if(existing){
    if(existing.actorStaffId!==actorStaffId||existing.revision!==command.expectedRevision+1||existing.action!==command.action||existing.reason!==reason)throw new SalonBookingError("COMMAND_CONFLICT","Command identity already used.");
    return {booking,event:existing,replayed:true};
  }
  if(booking.revision!==command.expectedRevision)throw new SalonBookingError("REVISION_CONFLICT","Refresh the appointment before updating.");
  let state:SalonBookingState;
  if(command.action==="START"&&booking.state==="BOOKED"&&reason===null)state="IN_SERVICE";
  else if(command.action==="COMPLETE"&&booking.state==="IN_SERVICE"&&reason===null)state="COMPLETED";
  else if(command.action==="CANCEL"&&booking.state==="BOOKED"&&reason!==null)state="CANCELLED";
  else if(command.action==="NO_SHOW"&&booking.state==="BOOKED"&&reason!==null)state="NO_SHOW";
  else throw new SalonBookingError("INVALID_TRANSITION","Appointment transition is not allowed.");
  const event:SalonBookingEvent={commandId,actorStaffId,revision:booking.revision+1,action:command.action,reason,state};
  return {booking:{...booking,state,revision:event.revision,events:[...booking.events,event]},event,replayed:false};
}
