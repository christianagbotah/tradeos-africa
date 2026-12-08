import { test } from "vitest";
import assert from "node:assert/strict";
import { createKitchenTicket, applyKitchenCommand, KitchenTicketError, type KitchenCommand, type KitchenTicket } from "../src/kitchen-tickets.js";
const scope = { businessId: "b1", branchId: "br1" };
const input = { ...scope, id: "ticket1", orderReference: "order1", pickupNumber: "R-00123",
  lines: [
    { id: "meal", station: "KITCHEN" as const, name: "Waakye", quantity: 2, modifiers: ["No pepper"], allergyNote: "Peanut allergy" },
    { id: "drink", station: "BAR" as const, name: "Drink", quantity: 1, modifiers: [], allergyNote: null },
  ],
};
function command(ticket: KitchenTicket, action: KitchenCommand["action"], station?: KitchenCommand["station"], reason?: string): KitchenCommand {
  return { ...scope, actorStaffId: "staff1", commandId: "c-" + ticket.revision,
    expectedRevision: ticket.revision, action, ...(station ? { station } : {}), ...(reason ? { reason } : {}) };
}
const step = (ticket: KitchenTicket, action: KitchenCommand["action"], station?: KitchenCommand["station"], reason?: string) =>
  applyKitchenCommand(ticket, command(ticket, action, station, reason));
test("routes stations independently and emits one pickup-ready edge", () => {
  let ticket = createKitchenTicket(input);
  assert.equal(ticket.lines[0]?.allergyNote, "Peanut allergy");
  assert.deepEqual(ticket.stations, { KITCHEN: "NEW", BAR: "NEW" });
  for (const action of ["ACCEPT", "START", "READY"] as const) {
    const result = step(ticket, action, "BAR");
    assert.equal(result.pickupBecameReady, false);
    ticket = result.ticket;
  }
  assert.equal(ticket.state, "NEW");
  ticket = step(ticket, "ACCEPT", "KITCHEN").ticket;
  ticket = step(ticket, "START", "KITCHEN").ticket;
  const ready = command(ticket, "READY", "KITCHEN");
  const result = applyKitchenCommand(ticket, ready);
  assert.equal(result.ticket.state, "READY");
  assert.equal(result.pickupBecameReady, true);
  const retry = applyKitchenCommand(result.ticket, ready);
  assert.equal(retry.replayed, true);
  assert.equal(retry.pickupBecameReady, false);
  assert.equal(retry.ticket.revision, 6);
  ticket = step(result.ticket, "SERVE", "KITCHEN").ticket;
  ticket = step(ticket, "SERVE", "BAR").ticket;
  assert.equal(step(ticket, "CLOSE").ticket.state, "CLOSED");
});
test("rejects skipped steps, stale revisions, foreign scope and changed replays", () => {
  const initial = createKitchenTicket(input);
  assert.throws(() => step(initial, "READY", "KITCHEN"), KitchenTicketError);
  assert.throws(() => step(initial, "CLOSE"), KitchenTicketError);
  assert.throws(() => step(initial, "ACCEPT", "GRILL"), KitchenTicketError);
  const first = command(initial, "ACCEPT", "KITCHEN");
  const next = applyKitchenCommand(initial, first).ticket;
  for (const bad of [{ ...first, branchId: "other" }, { ...first, action: "START" as const },
    { ...first, actorStaffId: "other" }, { ...first, commandId: "new" }]) {
    assert.throws(() => applyKitchenCommand(next, bad), KitchenTicketError);
  }
  assert.equal(initial.revision, 0);
  assert.equal(next.events.length, 1);
});
test("requires cancellation reason and prevents changing cancelled or served tickets", () => {
  const ticket = createKitchenTicket(input);
  assert.throws(() => step(ticket, "CANCEL"), KitchenTicketError);
  const cancelled = step(ticket, "CANCEL", undefined, "Customer cancelled").ticket;
  assert.equal(cancelled.state, "CANCELLED");
  assert.throws(() => step(cancelled, "ACCEPT", "BAR"), KitchenTicketError);
  let served = ticket;
  for (const action of ["ACCEPT", "START", "READY", "SERVE"] as const) served = step(served, action, "BAR").ticket;
  assert.throws(() => step(served, "CANCEL", undefined, "Already served"), KitchenTicketError);
});
test("rejects malformed lines and snapshots modifiers", () => {
  for (const lines of [[], [input.lines[0]!, input.lines[0]!], [{ ...input.lines[0]!, quantity: 0 }], [{ ...input.lines[0]!, quantity: Infinity }]]) {
    assert.throws(() => createKitchenTicket({ ...input, lines }), KitchenTicketError);
  }
  const source = { ...input, lines: [{ ...input.lines[0]!, modifiers: ["No pepper"] }] };
  const ticket = createKitchenTicket(source);
  source.lines[0]!.modifiers.push("changed");
  assert.deepEqual(ticket.lines[0]?.modifiers, ["No pepper"]);
});
