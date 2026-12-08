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

// Tab-local recovery survives reload, without retaining preparation notes in
// long-lived localStorage or transmitting them to a separate service.
const recoveryPrefix="tradeos.kitchen.pending.v1:";
export function kitchenRecoveryKey(accountId:string,actor:KitchenActorScope){
  return recoveryPrefix+JSON.stringify([accountId,actor.businessId,actor.branchId,actor.staffId,actor.clientId,actor.role]);
}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const plain=(x:unknown):x is Record<string,unknown>=>Boolean(x&&typeof x==="object"&&!Array.isArray(x));
const bounded=(x:unknown,max:number):x is string=>typeof x==="string"&&x.length>0&&x.length<=max&&x.trim()===x;
const only=(x:Record<string,unknown>,keys:string[])=>Object.keys(x).every(k=>keys.includes(k));
export function decodeKitchenRecovery(raw:string|null,key:string,actor:KitchenActorScope):KitchenPendingRequest|null{
  if(raw===null)return null;
  const bad=()=>{throw new Error("Unconfirmed preparation recovery is invalid. Contact support before creating another request.");};
  if(raw.length>600000)return bad();
  let envelope:unknown;
  try{envelope=JSON.parse(raw);}catch{return bad();}
  if(!plain(envelope)||envelope.key!==key||!plain(envelope.request))return bad();
  const request=envelope.request;
  if(!plain(request.body))return bad();
  const b=request.body;
  const path="/v1/kitchen/tickets";
  const scope="?businessId="+encodeURIComponent(actor.businessId)+"&branchId="+encodeURIComponent(actor.branchId);
  if(request.method==="PATCH"){
    if(!only(request,["method","path","ticketId","body"])||typeof request.ticketId!=="string"||!uuid.test(request.ticketId)||
      request.path!==path+"/"+encodeURIComponent(request.ticketId)+scope||!only(b,["commandId","expectedRevision","action","station","reason"])||
      typeof b.commandId!=="string"||!uuid.test(b.commandId)||typeof b.expectedRevision!=="number"||!Number.isSafeInteger(b.expectedRevision)||b.expectedRevision<0)return bad();
    if(b.action==="CLOSE"){if(b.station!==undefined||b.reason!==undefined)return bad();}
    else if(b.action==="CANCEL"){if(b.station!==undefined||typeof b.reason!=="string"||!b.reason.trim()||b.reason.trim().length>500||b.reason.length>500)return bad();}
    else if(!["ACCEPT","START","READY","SERVE"].includes(String(b.action))||!KITCHEN_STATIONS.includes(b.station as KitchenStation)||b.reason!==undefined)return bad();
  }else if(request.method==="POST"){
    if(!only(request,["method","path","body"])||request.path!==path+scope||!only(b,["orderReference","pickupNumber","lines"])||
      !bounded(b.orderReference,128)||!bounded(b.pickupNumber,40)||!Array.isArray(b.lines)||b.lines.length<1||b.lines.length>100)return bad();
    const ids=new Set<string>();
    for(const line of b.lines){
      if(!plain(line)||!only(line,["id","station","name","quantity","modifiers","allergyNote"])||!bounded(line.id,128)||ids.has(line.id)||
        !bounded(line.name,160)||!KITCHEN_STATIONS.includes(line.station as KitchenStation)||typeof line.quantity!=="number"||!Number.isSafeInteger(line.quantity)||line.quantity<1||line.quantity>1000||
        !Array.isArray(line.modifiers)||line.modifiers.length>20||!line.modifiers.every(m=>bounded(m,160))||
        !(line.allergyNote===null||bounded(line.allergyNote,500)))return bad();
      ids.add(line.id);
    }
  }else return bad();
  return request as unknown as KitchenPendingRequest;
}
export function persistKitchenRecovery(storage:Pick<Storage,"getItem"|"setItem">,key:string,actor:KitchenActorScope,request:KitchenPendingRequest){
  const raw=JSON.stringify({key,request});
  decodeKitchenRecovery(raw,key,actor);
  const existing=storage.getItem(key);
  if(existing!==null&&existing!==raw)throw new Error("A different preparation request is already awaiting confirmation.");
  storage.setItem(key,raw);
  if(storage.getItem(key)!==raw)throw new Error("Preparation recovery could not be saved.");
}
export function clearKitchenRecovery(storage:Pick<Storage,"getItem"|"removeItem">,key:string,request:KitchenPendingRequest){
  if(storage.getItem(key)!==JSON.stringify({key,request}))throw new Error("Preparation recovery changed before confirmation.");
  storage.removeItem(key);
  if(storage.getItem(key)!==null)throw new Error("Preparation recovery could not be cleared.");
}

/** Public announcements use only a non-personal pickup code from a fresh scoped ticket. */
export function kitchenPickupAnnouncement(expected:KitchenTicket, fresh:unknown, scope:KitchenScope):string|null{
  if(!fresh||typeof fresh!=="object")return null;
  const ticket=fresh as KitchenTicket;
  if(ticket.id!==expected.id||ticket.businessId!==scope.businessId||ticket.branchId!==scope.branchId||
    expected.businessId!==scope.businessId||expected.branchId!==scope.branchId||
    expected.state!=="READY"||ticket.state!=="READY"||ticket.revision!==expected.revision||
    ticket.pickupNumber!==expected.pickupNumber)return null;
  // Refuse arbitrary free text, names without a numeric code, control characters,
  // and unusually long identifiers. Never speak order references or line details.
  const code=ticket.pickupNumber;
  if(typeof code!=="string"||!(/^(?=[A-Za-z0-9-]{1,24}$)(?=.*[0-9])[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/).test(code))return null;
  const stations=Object.values(ticket.stations??{});
  if(stations.length===0||!stations.every(state=>state==="READY"))return null;
  return "Pickup "+code.split("").map(char=>char==="-"?"":char).filter(Boolean).join(" ")+". Your order is ready.";
}
