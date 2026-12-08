import {test} from "vitest";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {enterParking,exitParking,parkingTicket,parseParkingTicket,parkingBayCode} from "../src/parking-occupancy.js";
const scope={businessId:randomUUID(),branchId:randomUUID()},actor=randomUUID(),at="2026-12-07T10:00:00.000Z";
test("normalizes bay and exposes opaque scanner ticket only",()=>{
 const s=enterParking(scope,{sessionId:randomUUID(),bayCode:" a-01 ",commandId:randomUUID(),actorStaffId:actor,occurredAt:at});
 assert.equal(s.bayCode,"A-01");assert.equal(parseParkingTicket(parkingTicket(s.sessionId)),s.sessionId);
 assert.throws(()=>parkingBayCode("car plate / phone"));assert.throws(()=>parseParkingTicket("https://example.test"));
});
test("exit uses exact replay, rejects foreign scope and repeated exits",()=>{
 const s=enterParking(scope,{sessionId:randomUUID(),bayCode:"A-02",commandId:randomUUID(),actorStaffId:actor,occurredAt:at});
 const cmd={...scope,commandId:randomUUID(),actorStaffId:actor,expectedRevision:0,occurredAt:"2026-12-07T11:00:00.000Z",reason:"Vehicle left"};
 const done=exitParking(s,cmd);assert.equal(done.session.state,"EXITED");assert.equal(exitParking(done.session,cmd).replayed,true);
 assert.throws(()=>exitParking(s,{...cmd,branchId:randomUUID()}));assert.throws(()=>exitParking(done.session,{...cmd,commandId:randomUUID()}));assert.throws(()=>exitParking(done.session,{...cmd,reason:"Changed"}));
});
