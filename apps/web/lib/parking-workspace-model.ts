import type {SalonActor} from "./salon-workspace-model";
export type ParkingScope={businessId:string;branchId:string};
export type ParkingTicket=ParkingScope&{sessionId:string;bayId:string;bayCode:string;ticket:string;entryCommandId:string;enteredBy:string;enteredAt:string;state:"OCCUPIED"|"EXITED";revision:0|1;exitCommandId:string|null;exitedBy:string|null;exitedAt:string|null;exitReason:string|null};
export type ParkingBay={bayId:string;bayCode:string;session:ParkingTicket|null};
export type ParkingView=ParkingScope&{capacity:number;occupied:number;available:number;bays:ParkingBay[];recentExited:ParkingTicket[];hasOlderExited:boolean};
export type ParkingCommand={kind:"BAY";bayId:string;bayCode:string}|{kind:"ENTRY";sessionId:string;commandId:string;bayId:string}|{kind:"EXIT";sessionId:string;commandId:string;expectedRevision:0;reason:string};
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const plain=(v:unknown):v is Record<string,unknown>=>Boolean(v&&typeof v==="object"&&!Array.isArray(v));
const code=(v:unknown):v is string=>typeof v==="string"&&v.length<=24&&/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(v);
const reason=(v:unknown):v is string=>typeof v==="string"&&v.trim()===v&&v.length>0&&v.length<=250&&!/[\u0000-\u001f\u007f]/.test(v);
const timestamp=(v:unknown):v is string=>typeof v==="string"&&Number.isFinite(Date.parse(v));
export function normalizeBay(value:string){const v=value.trim().toUpperCase();if(!code(v))throw new Error("Enter a bay code such as A-01.");return v;}
export function parseParkingLookup(value:string){const v=value.trim(),prefix="TRADEOS:PARKING:V1:",id=v.startsWith(prefix)?v.slice(prefix.length):v;if(!uuid(id))throw new Error("Scan or enter a valid parking ticket.");return id.toLowerCase();}
function sameScope(v:Record<string,unknown>,s:ParkingScope){return v.businessId===s.businessId&&v.branchId===s.branchId;}
export function verifyParkingTicket(v:unknown,s:ParkingScope):ParkingTicket{
 if(!plain(v)||!sameScope(v,s)||!uuid(v.sessionId)||!uuid(v.bayId)||!code(v.bayCode)||v.ticket!=="TRADEOS:PARKING:V1:"+v.sessionId||!uuid(v.entryCommandId)||!uuid(v.enteredBy)||!timestamp(v.enteredAt))throw new Error("Parking ticket evidence invalid.");
 if(v.state==="OCCUPIED"){if(v.revision!==0||v.exitCommandId!==null||v.exitedBy!==null||v.exitedAt!==null||v.exitReason!==null)throw new Error("Occupied ticket contains exit evidence.");}
 else if(v.state!=="EXITED"||v.revision!==1||!uuid(v.exitCommandId)||v.exitCommandId===v.entryCommandId||!uuid(v.exitedBy)||!timestamp(v.exitedAt)||Date.parse(v.exitedAt)<Date.parse(v.enteredAt)||!reason(v.exitReason))throw new Error("Parking exit evidence invalid.");
 return v as unknown as ParkingTicket;
}
export function verifyParkingView(v:unknown,s:ParkingScope):ParkingView{
 if(!plain(v)||!sameScope(v,s)||!Array.isArray(v.bays)||v.bays.length>500||!Array.isArray(v.recentExited)||v.recentExited.length>50||typeof v.hasOlderExited!=="boolean")throw new Error("Parking occupancy unavailable.");
 const ids=new Set<string>(),codes=new Set<string>(),tickets=new Set<string>();let occupied=0;
 for(const b of v.bays){if(!plain(b)||!uuid(b.bayId)||!code(b.bayCode)||ids.has(b.bayId)||codes.has(b.bayCode))throw new Error("Invalid bay capacity evidence.");ids.add(b.bayId);codes.add(b.bayCode);
  if(b.session!==null){const p=verifyParkingTicket(b.session,s);if(p.bayId!==b.bayId||p.bayCode!==b.bayCode||p.state!=="OCCUPIED"||tickets.has(p.sessionId))throw new Error("Invalid occupied bay evidence.");tickets.add(p.sessionId);occupied++;}
 }
 for(const x of v.recentExited){const p=verifyParkingTicket(x,s);if(p.state!=="EXITED"||!ids.has(p.bayId)||tickets.has(p.sessionId))throw new Error("Invalid exit history.");tickets.add(p.sessionId);}
 if(v.capacity!==v.bays.length||v.occupied!==occupied||v.available!==v.bays.length-occupied)throw new Error("Parking totals do not reconcile.");
 return v as unknown as ParkingView;
}
export function parkingRecoveryKey(accountId:string,a:SalonActor){return "tradeos.parking.pending.v1:"+JSON.stringify([accountId,a.businessId,a.branchId,a.staffId,a.clientId,a.role]);}
export function decodeParkingCommand(raw:string|null,key:string):ParkingCommand|null{
 if(raw===null)return null;const bad=()=>{throw new Error("Unconfirmed parking recovery is invalid. Contact support before another change.");};
 if(raw.length>3000)return bad();let v:unknown;try{v=JSON.parse(raw);}catch{return bad();}
 if(!plain(v)||Object.keys(v).length!==2||v.key!==key||!plain(v.command))return bad();
 const c=v.command;
 if(c.kind==="BAY"&&Object.keys(c).length===3&&uuid(c.bayId)&&code(c.bayCode))return c as unknown as ParkingCommand;
 if(c.kind==="ENTRY"&&Object.keys(c).length===4&&uuid(c.bayId)&&uuid(c.sessionId)&&uuid(c.commandId))return c as unknown as ParkingCommand;
 if(c.kind==="EXIT"&&Object.keys(c).length===5&&uuid(c.sessionId)&&uuid(c.commandId)&&c.expectedRevision===0&&reason(c.reason))return c as unknown as ParkingCommand;
 return bad();
}
export function saveParkingCommand(storage:Pick<Storage,"getItem"|"setItem">,key:string,command:ParkingCommand){const raw=JSON.stringify({key,command});decodeParkingCommand(raw,key);const prior=storage.getItem(key);if(prior!==null&&prior!==raw)throw new Error("Another parking change awaits confirmation.");storage.setItem(key,raw);if(storage.getItem(key)!==raw)throw new Error("Parking recovery could not be saved.");}
export function clearParkingCommand(storage:Pick<Storage,"getItem"|"removeItem">,key:string,command:ParkingCommand){if(storage.getItem(key)!==JSON.stringify({key,command}))throw new Error("Parking recovery changed.");storage.removeItem(key);if(storage.getItem(key)!==null)throw new Error("Parking recovery could not be cleared.");}
export function confirmParkingCommand(value:unknown,c:ParkingCommand,a:SalonActor){
 if(!plain(value)||typeof value.replayed!=="boolean")throw new Error("Parking confirmation unavailable.");
 if(c.kind==="BAY"){const b=value.bay;if(!plain(b)||!sameScope(b,a)||b.bayId!==c.bayId||b.bayCode!==c.bayCode||b.createdByStaffId!==a.staffId)throw new Error("Bay confirmation differs.");return {replayed:value.replayed,session:null};}
 const s=verifyParkingTicket(value.session,a);
 if(s.sessionId!==c.sessionId||(c.kind==="ENTRY"?(s.bayId!==c.bayId||s.entryCommandId!==c.commandId||s.enteredBy!==a.staffId||(!value.replayed&&s.state!=="OCCUPIED")):(s.state!=="EXITED"||s.exitCommandId!==c.commandId||s.exitedBy!==a.staffId||s.exitReason!==c.reason)))throw new Error("Parking confirmation differs.");
 return {replayed:value.replayed,session:s};
}
