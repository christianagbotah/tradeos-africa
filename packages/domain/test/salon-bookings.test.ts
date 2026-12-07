import {test} from "vitest";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createSalonBooking,applySalonBookingCommand,sameSalonDraft} from "../src/salon-bookings.js";
const scope={businessId:randomUUID(),branchId:randomUUID()},actor=randomUUID();
const draft={bookingId:randomUUID(),staffId:randomUUID(),chairCode:" chair-1 ",serviceLabel:"Haircut",startsAt:"2026-12-07T09:00:00.000Z",endsAt:"2026-12-07T09:30:00.000Z"};
const booking=()=>createSalonBooking(draft,scope,actor);
test("validates explicit timestamps and bounded duration",()=>{
 const b=booking();assert.equal(b.chairCode,"CHAIR-1");assert.equal(b.state,"BOOKED");assert.ok(sameSalonDraft(b,booking()));
 for(const patch of [{startsAt:"2026-12-07T09:00"},{startsAt:"2026-02-30T09:00:00.000Z"},{endsAt:draft.startsAt},{chairCode:"<chair>"},{staffId:"bad"}])assert.throws(()=>createSalonBooking({...draft,...patch},scope,actor));
 assert.equal(sameSalonDraft(b,{...b,createdByStaffId:randomUUID()}),false);
});
test("serial transitions and exact command replay",()=>{
 const b=booking();const c={...scope,actorStaffId:actor,commandId:randomUUID(),expectedRevision:0,action:"START" as const};
 const started=applySalonBookingCommand(b,c);assert.equal(started.booking.state,"IN_SERVICE");
 const completed=applySalonBookingCommand(started.booking,{...c,commandId:randomUUID(),expectedRevision:1,action:"COMPLETE"});
 assert.equal(completed.booking.state,"COMPLETED");assert.equal(completed.booking.events.length,2);
 assert.equal(applySalonBookingCommand(completed.booking,c).replayed,true);
 assert.throws(()=>applySalonBookingCommand(completed.booking,{...c,actorStaffId:randomUUID()}));
 assert.throws(()=>applySalonBookingCommand(started.booking,{...c,commandId:randomUUID()}));
});
test("cancellation/no-show require reason and cannot silently end active service",()=>{
 const b=booking(),c={...scope,actorStaffId:actor,commandId:randomUUID(),expectedRevision:0,action:"CANCEL" as const};
 assert.throws(()=>applySalonBookingCommand(b,c));assert.throws(()=>applySalonBookingCommand(b,{...c,branchId:randomUUID(),reason:"Cancelled"}));
 assert.equal(applySalonBookingCommand(b,{...c,reason:"Customer cancelled"}).booking.state,"CANCELLED");
 assert.equal(applySalonBookingCommand(b,{...c,action:"NO_SHOW",reason:"Did not attend"}).booking.state,"NO_SHOW");
 const started=applySalonBookingCommand(b,{...c,action:"START"}).booking;
 assert.throws(()=>applySalonBookingCommand(started,{...c,commandId:randomUUID(),expectedRevision:1,reason:"Cancelled"}));
});
