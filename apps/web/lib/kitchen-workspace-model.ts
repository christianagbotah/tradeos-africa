import type { KitchenAction, KitchenStation, PreparationState, KitchenTicketLine } from "@tradeos/contracts";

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
