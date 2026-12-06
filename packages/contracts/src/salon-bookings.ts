/** Operational appointment; never creates a sale, payment, tip or commission. */
export type SalonBookingState = "BOOKED" | "IN_SERVICE" | "COMPLETED" | "CANCELLED" | "NO_SHOW";
export type SalonBookingAction = "START" | "COMPLETE" | "CANCEL" | "NO_SHOW";
export interface SalonBookingScope {businessId:string;branchId:string}
export interface SalonBookingDraft {
  bookingId:string; staffId:string; chairCode:string; serviceLabel:string;
  startsAt:string; endsAt:string;
}
export interface SalonBookingEvent {
  commandId:string;actorStaffId:string;revision:number;action:SalonBookingAction;reason:string|null;state:SalonBookingState;
}
export interface SalonBooking extends SalonBookingDraft, SalonBookingScope {
  createdByStaffId:string; state:SalonBookingState;revision:number;events:readonly SalonBookingEvent[];
}
export interface SalonBookingCommand extends SalonBookingScope {
  commandId:string;actorStaffId:string;expectedRevision:number;action:SalonBookingAction;reason?:string;
}
