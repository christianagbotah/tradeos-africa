/** Preparation-only restaurant workflow; never posts money or inventory. */
export type KitchenStation = "KITCHEN" | "GRILL" | "BAR";
export type PreparationState = "NEW" | "ACCEPTED" | "PREPARING" | "READY" | "SERVED";
export type KitchenTicketState = PreparationState | "CLOSED" | "CANCELLED";
export interface KitchenScope { businessId: string; branchId: string }
export interface KitchenTicketLine {
  id: string; station: KitchenStation; name: string; quantity: number;
  modifiers: readonly string[]; allergyNote: string | null;
}
export interface KitchenTicketInput extends KitchenScope {
  id: string; orderReference: string; pickupNumber: string; lines: readonly KitchenTicketLine[];
}
export type KitchenAction = "ACCEPT" | "START" | "READY" | "SERVE" | "CLOSE" | "CANCEL";
export interface KitchenCommand extends KitchenScope {
  commandId: string; expectedRevision: number; actorStaffId: string;
  action: KitchenAction; station?: KitchenStation; reason?: string;
}
export interface KitchenEvent {
  commandId: string; revision: number; actorStaffId: string; action: KitchenAction;
  station: KitchenStation | null; reason: string | null; ticketState: KitchenTicketState;
}
export interface KitchenTicket extends KitchenTicketInput {
  revision: number; state: KitchenTicketState;
  stations: Readonly<Partial<Record<KitchenStation, PreparationState>>>;
  events: readonly KitchenEvent[];
}
export class KitchenTicketError extends Error {
  readonly code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}
const stationOrder: readonly KitchenStation[] = ["KITCHEN", "GRILL", "BAR"];
const progress: readonly PreparationState[] = ["NEW", "ACCEPTED", "PREPARING", "READY", "SERVED"];
const actions: ReadonlyMap<KitchenAction, readonly [PreparationState, PreparationState]> = new Map([
  ["ACCEPT", ["NEW", "ACCEPTED"]], ["START", ["ACCEPTED", "PREPARING"]],
  ["READY", ["PREPARING", "READY"]], ["SERVE", ["READY", "SERVED"]],
]);
function text(value: unknown, max: number): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) {
    throw new KitchenTicketError("INVALID_TICKET", "A required ticket field is invalid.");
  }
  return value.trim();
}
export function createKitchenTicket(input: KitchenTicketInput): KitchenTicket {
  const scope = { businessId: text(input.businessId, 128), branchId: text(input.branchId, 128) };
  if (!Array.isArray(input.lines) || input.lines.length < 1 || input.lines.length > 100) {
    throw new KitchenTicketError("INVALID_TICKET", "A ticket requires 1–100 preparation lines.");
  }
  const ids = new Set<string>();
  const stations: Partial<Record<KitchenStation, PreparationState>> = {};
  const lines = input.lines.map((line: KitchenTicketLine) => {
    const id = text(line.id, 128);
    if (ids.has(id) || !stationOrder.includes(line.station) ||
        !Number.isSafeInteger(line.quantity) || line.quantity < 1 || line.quantity > 1000 ||
        !Array.isArray(line.modifiers) || line.modifiers.length > 20) {
      throw new KitchenTicketError("INVALID_TICKET", "Invalid or duplicate preparation line.");
    }
    ids.add(id); stations[line.station] = "NEW";
    return { id, station: line.station, name: text(line.name, 160), quantity: line.quantity,
      modifiers: line.modifiers.map((m: string) => text(m, 160)),
      allergyNote: line.allergyNote === null ? null : text(line.allergyNote, 500) };
  });
  return { ...scope, id: text(input.id, 128), orderReference: text(input.orderReference, 128),
    pickupNumber: text(input.pickupNumber, 40), lines, stations, revision: 0, state: "NEW", events: [] };
}
/** Caller supplies authenticated actor and persisted ticket; permissions and
 * atomic revision/event persistence must be enforced by the server.
 */
export function applyKitchenCommand(ticket: KitchenTicket, command: KitchenCommand): {
  ticket: KitchenTicket; event: KitchenEvent; replayed: boolean; pickupBecameReady: boolean;
} {
  if (ticket.businessId !== command.businessId || ticket.branchId !== command.branchId) {
    throw new KitchenTicketError("SCOPE_MISMATCH", "Ticket belongs to another branch.");
  }
  if (!Number.isSafeInteger(command.expectedRevision) || command.expectedRevision < 0) {
    throw new KitchenTicketError("REVISION_CONFLICT", "Invalid ticket revision.");
  }
  const commandId = text(command.commandId, 128), actorStaffId = text(command.actorStaffId, 128);
  const station = command.station ?? null;
  const reason = command.reason === undefined ? null : text(command.reason, 500);
  const existing = ticket.events.find(event => event.commandId === commandId);
  if (existing) {
    if (existing.actorStaffId !== actorStaffId || existing.action !== command.action ||
        existing.station !== station || existing.reason !== reason ||
        existing.revision !== command.expectedRevision + 1) {
      throw new KitchenTicketError("COMMAND_CONFLICT", "Command identity was already used.");
    }
    return { ticket, event: existing, replayed: true, pickupBecameReady: false };
  }
  if (command.expectedRevision !== ticket.revision) {
    throw new KitchenTicketError("REVISION_CONFLICT", "Refresh the preparation ticket before changing it.");
  }
  if (ticket.state === "CLOSED" || ticket.state === "CANCELLED") {
    throw new KitchenTicketError("TICKET_TERMINAL", "Ticket is already closed or cancelled.");
  }
  const stations = { ...ticket.stations };
  let state: KitchenTicketState;
  if (command.action === "CLOSE") {
    if (station !== null || reason !== null || ticket.state !== "SERVED") {
      throw new KitchenTicketError("INVALID_TRANSITION", "All stations must be served before closing.");
    }
    state = "CLOSED";
  } else if (command.action === "CANCEL") {
    if (station !== null || !reason || Object.values(stations).includes("SERVED")) {
      throw new KitchenTicketError("INVALID_TRANSITION", "Cancellation requires a reason and no served station.");
    }
    state = "CANCELLED";
  } else {
    const transition = actions.get(command.action);
    if (!transition || station === null || !stationOrder.includes(station) ||
        reason !== null || stations[station] !== transition[0]) {
      throw new KitchenTicketError("INVALID_TRANSITION", "Preparation steps must be completed in order.");
    }
    stations[station] = transition[1];
    state = progress[Math.min(...Object.values(stations).map(s => progress.indexOf(s)))]!;
  }
  const event: KitchenEvent = { commandId, revision: ticket.revision + 1, actorStaffId,
    action: command.action, station, reason, ticketState: state };
  return { ticket: { ...ticket, stations, state, revision: event.revision, events: [...ticket.events, event] },
    event, replayed: false, pickupBecameReady: state === "READY" && ticket.state !== "READY" };
}
