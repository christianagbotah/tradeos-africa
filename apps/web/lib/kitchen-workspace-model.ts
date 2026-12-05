import type { KitchenAction, KitchenStation, PreparationState, KitchenTicketLine, KitchenTicket, KitchenEvent, KitchenScope } from "@tradeos/contracts";

export const KITCHEN_STATIONS: readonly KitchenStation[] = ["KITCHEN","GRILL","BAR"];
export const NEXT_PREPARATION_ACTION: Readonly<Partial<Record<PreparationState,KitchenAction>>> = {
  NEW:"ACCEPT", ACCEPTED:"START", PREPARING:"READY", READY:"SERVE",
};
export interface KitchenDraftLine {
  id: string; name: string; quantity: string; station: KitchenStation; modifiers: string; allergyNote: string;
}
export function preparationDraft(orderReference: string, pickupNumber: string, rows: readonly KitchenDraftLine[]) {
  const order=orderReference.trim(),pickup=pickupNumber.trim();
  if(!order||order.length>128||!pickup||pickup.length>40||rows.length<1||rows.length>100) throw new Error("Enter an order reference, pickup number and at least one preparation line.");
  const lines:KitchenTicketLine[]=rows.map(row=>{
    const name=row.name.trim(),quantity=Number(row.quantity),modifiers=row.modifiers.split(",").map(x=>x.trim()).filter(Boolean),allergyNote=row.allergyNote.trim();
    if(!name||name.length>160||!/^\d+$/.test(row.quantity)||!Number.isSafeInteger(quantity)||quantity<1||quantity>1000||!KITCHEN_STATIONS.includes(row.station)||modifiers.length>20||modifiers.some(x=>x.length>160)||allergyNote.length>500)throw new Error("Check item name, whole-number quantity, station and preparation notes.");
    return {id:row.id,name,quantity,station:row.station,modifiers,allergyNote:allergyNote||null};
  });
  if(new Set(lines.map(l=>l.id)).size!==lines.length)throw new Error("Duplicate preparation lines.");
  return {orderReference:order,pickupNumber:pickup,lines};
}

export type KitchenPendingRequest =
  | { path:string; method:"POST"; body:ReturnType<typeof preparationDraft> }
  | { path:string; method:"PATCH"; ticketId:string; body:{commandId:string;expectedRevision:number;action:KitchenAction;station?:KitchenStation;reason?:string} };

export type KitchenActorScope=KitchenScope & {staffId:string;clientId:string;role:string};
export function matchesKitchenActor(expected:KitchenActorScope,actual:KitchenActorScope|null):boolean {
  return Boolean(actual&&expected.businessId===actual.businessId&&expected.branchId===actual.branchId&&
    expected.staffId===actual.staffId&&expected.clientId===actual.clientId&&expected.role===actual.role);
}

/** Only confirm the original operation, including a replay after further progress. */
export function confirmPreparationResponse(request:KitchenPendingRequest,value:unknown,scope:KitchenActorScope) {
  const response=value as {ticket?:KitchenTicket;event?:KitchenEvent;replayed?:boolean;pickupBecameReady?:boolean}|null;
  const ticket=response?.ticket;
  const invalid=()=>{throw new Error("Ticket confirmation could not be verified.");};
  if(!ticket||ticket.businessId!==scope.businessId||ticket.branchId!==scope.branchId||
    typeof ticket.id!=="string"||!ticket.id||!Number.isSafeInteger(ticket.revision)||ticket.revision<0||
    typeof response?.replayed!=="boolean")return invalid();
  if(request.method==="POST"){
    const body=request.body;
    if(ticket.orderReference!==body.orderReference||ticket.pickupNumber!==body.pickupNumber||
      !Array.isArray(ticket.lines)||ticket.lines.length!==body.lines.length||
      !body.lines.every((line,i)=>{
        const actual=ticket.lines[i];
        return actual&&actual.id===line.id&&actual.station===line.station&&actual.name===line.name&&
          actual.quantity===line.quantity&&actual.allergyNote===line.allergyNote&&Array.isArray(actual.modifiers)&&
          JSON.stringify(actual.modifiers)===JSON.stringify(line.modifiers);
      })||(!response.replayed&&(ticket.revision!==0||ticket.state!=="NEW")))return invalid();
    return {replayed:response.replayed,pickupBecameReady:false};
  }
  const body=request.body,event=response.event;
  const matches=(item:KitchenEvent|undefined)=>Boolean(item&&item.commandId===body.commandId&&
    item.actorStaffId===scope.staffId&&item.revision===body.expectedRevision+1&&item.action===body.action&&
    item.station===(body.station??null)&&item.reason===(body.reason?.trim()??null));
  if(ticket.id!==request.ticketId||!matches(event)||!Array.isArray(ticket.events)||
    !ticket.events.some(matches)||ticket.revision<body.expectedRevision+1||
    (!response.replayed&&(ticket.revision!==body.expectedRevision+1||ticket.state!==event?.ticketState))||
    typeof response.pickupBecameReady!=="boolean"||
    (response.pickupBecameReady&&(response.replayed||body.action!=="READY"||ticket.state!=="READY")))return invalid();
  return {replayed:response.replayed,pickupBecameReady:response.pickupBecameReady};
}
