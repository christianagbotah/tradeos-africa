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
