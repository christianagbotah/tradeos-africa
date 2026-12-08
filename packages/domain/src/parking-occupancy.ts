/** Parking occupancy is operational evidence, not payment authorization.
 * A ticket is an opaque random ID and contains no plate, name or phone.
 */
export type ParkingScope={businessId:string;branchId:string};
export type ParkingSession=ParkingScope&{sessionId:string;bayCode:string;entryCommandId:string;enteredBy:string;enteredAt:string;state:"OCCUPIED"|"EXITED";revision:0|1;exitCommandId:string|null;exitedBy:string|null;exitedAt:string|null;exitReason:string|null};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function id(v:unknown):string{if(typeof v!=="string"||!uuid.test(v))throw new Error("Valid parking identifier required.");return v.toLowerCase();}
function instant(v:string):string{if(typeof v!=="string"||!Number.isFinite(Date.parse(v))||new Date(Date.parse(v)).toISOString()!==v)throw new Error("Invalid parking timestamp.");return v;}
export function parkingBayCode(v:unknown):string{
 if(typeof v!=="string")throw new Error("Bay code required.");const code=v.trim().toUpperCase();
 if(!/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(code)||code.length>24)throw new Error("Use a short bay code, such as A-01.");return code;
}
export function parkingTicket(sessionId:string){return "TRADEOS:PARKING:V1:"+id(sessionId);}
export function parseParkingTicket(value:string):string{
 if(typeof value!=="string")throw new Error("Parking ticket required.");
 const s=value.trim();return id(s.startsWith("TRADEOS:PARKING:V1:")?s.slice("TRADEOS:PARKING:V1:".length):s);
}
export function enterParking(scope:ParkingScope,input:{sessionId:string;bayCode:string;commandId:string;actorStaffId:string;occurredAt:string}):ParkingSession{
 return {businessId:id(scope.businessId),branchId:id(scope.branchId),sessionId:id(input.sessionId),bayCode:parkingBayCode(input.bayCode),entryCommandId:id(input.commandId),enteredBy:id(input.actorStaffId),enteredAt:instant(input.occurredAt),state:"OCCUPIED",revision:0,exitCommandId:null,exitedBy:null,exitedAt:null,exitReason:null};
}
export function exitParking(session:ParkingSession,input:ParkingScope&{commandId:string;actorStaffId:string;expectedRevision:number;occurredAt:string;reason:string}){
 const commandId=id(input.commandId),actor=id(input.actorStaffId),at=instant(input.occurredAt);
 if(id(input.businessId)!==session.businessId||id(input.branchId)!==session.branchId)throw new Error("Parking session belongs to another branch.");
 if(typeof input.reason!=="string"||!input.reason.trim()||input.reason.trim().length>250||/[\u0000-\u001f\u007f]/.test(input.reason))throw new Error("Exit note required.");
 const reason=input.reason.trim();
 if(session.exitCommandId===commandId){if(session.exitedBy!==actor||session.exitReason!==reason||input.expectedRevision!==0)throw new Error("Parking command conflict.");return {session,replayed:true};}
 if(session.state!=="OCCUPIED"||session.revision!==0||input.expectedRevision!==0||session.entryCommandId===commandId||Date.parse(at)<Date.parse(session.enteredAt))throw new Error("Parking session revision or timestamp conflict.");
 return {session:{...session,state:"EXITED" as const,revision:1 as const,exitCommandId:commandId,exitedBy:actor,exitedAt:at,exitReason:reason},replayed:false};
}
