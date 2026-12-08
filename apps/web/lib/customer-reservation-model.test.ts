import {test} from "vitest";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {parsePickupQuantity,pickupAmount,verifyQuote,verifyReservations,reservationKey,decodeReservation,saveReservation,clearReservation,confirmReservation,type Command} from "./customer-reservation-model";
const actor={businessId:randomUUID(),branchId:randomUUID(),staffId:randomUUID(),clientId:randomUUID(),role:"OWNER"},scope={businessId:actor.businessId,branchId:actor.branchId},currency="GHS",customerId=randomUUID(),itemId=randomUUID(),reservationId=randomUUID();
const create:Command={kind:"RESERVE",reservationId,customerId,itemId,quantity:8,expectedUnitMinor:500,note:"Hold stock"};
const initial={...scope,reservationId,customerId,itemId,unitCode:"kg",quantity:8,remaining:8,picked:0,cancelled:0,quotedUnitMinor:500,currencyCode:currency,actorStaffId:actor.staffId,note:create.note,createdAt:"2026-12-07T10:00:00.000Z"};
const pickup:Command={kind:"PICKUP",reservationId,commandId:randomUUID(),quantity:3,expectedUnitMinor:600,paymentMethod:"CUSTOMER_CREDIT",note:"Physical collection",physicalConfirmed:true};
const event={...scope,eventId:randomUUID(),reservationId,commandId:pickup.commandId,actorStaffId:actor.staffId,kind:"PICKUP",quantity:3,expectedUnitMinor:600,paymentMethod:"CUSTOMER_CREDIT",note:pickup.note,occurredAt:"2026-12-07T11:00:00.000Z",saleId:randomUUID(),amountMinor:1800};
test("verifies exact quantities, quote scope and changed pickup price",()=>{
 assert.equal(parsePickupQuantity("0.33333333"),.33333333);assert.equal(parsePickupQuantity("0.000000001"),null);assert.equal(pickupAmount(.33333333,301),100);
 const quote={...scope,customerId,itemId,unitCode:"kg",currencyCode:currency,unitMinor:600,available:2};
 assert.equal(verifyQuote(quote,scope,currency,customerId,itemId).unitMinor,600);
 assert.throws(()=>verifyQuote({...quote,customerId:randomUUID()},scope,currency,customerId,itemId));
 const v={...scope,reservations:[{...initial,remaining:5,picked:3}],events:[event],hasMore:false,hasOlderEvents:false};
 assert.equal(verifyReservations(v,scope,currency).reservations[0]?.remaining,5);
 assert.throws(()=>verifyReservations({...v,reservations:[{...initial,remaining:4,picked:3}]},scope,currency));
 assert.throws(()=>verifyReservations({...v,events:[{...event,amountMinor:1500}]},scope,currency));
});
test("preserves original pickup command, validates response and prevents replacement",()=>{
 const key=reservationKey("account",actor),map=new Map<string,string>(),storage={getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>{map.set(k,v);},removeItem:(k:string)=>{map.delete(k);}};
 saveReservation(storage,key,create);assert.deepEqual(decodeReservation(storage.getItem(key),key),create);assert.throws(()=>saveReservation(storage,key,pickup));
 assert.equal(confirmReservation({reservation:initial,replayed:false},create,actor,currency).reservation.remaining,8);clearReservation(storage,key,create);
 saveReservation(storage,key,pickup);assert.deepEqual(decodeReservation(storage.getItem(key),key),pickup);
 const result={reservation:{...initial,remaining:5,picked:3},event,replayed:true};
 assert.equal(confirmReservation(result,pickup,actor,currency).reservation.remaining,5);
 assert.throws(()=>confirmReservation({...result,event:{...event,commandId:randomUUID()}},pickup,actor,currency));clearReservation(storage,key,pickup);
});
