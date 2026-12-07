import type {SalonBooking,SalonBookingDraft,SalonBookingAction,SalonBookingEvent,SalonBookingScope} from "@tradeos/contracts";
export type SalonActor=SalonBookingScope&{staffId:string;clientId:string;role:string};
export type SalonRequest=
 | {method:"POST";body:SalonBookingDraft}
 | {method:"PATCH";bookingId:string;body:{commandId:string;expectedRevision:number;action:SalonBookingAction;reason?:string}};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isId=(v:unknown):v is string=>typeof v==="string"&&uuid.test(v);
const text=(v:unknown,max:number):v is string=>typeof v==="string"&&v.length>0&&v.length<=max&&v.trim()===v&&!/[\u0000-\u001f\u007f]/.test(v);
const plain=(v:unknown):v is Record<string,unknown>=>Boolean(v&&typeof v==="object"&&!Array.isArray(v));
const only=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).every(k=>keys.includes(k));
const instant=(v:unknown):v is string=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(Date.parse(v)).toISOString()===v;
export function salonActorMatches(a:SalonActor,b:SalonActor|null):boolean{
 return Boolean(b&&a.businessId===b.businessId&&a.branchId===b.branchId&&a.staffId===b.staffId&&a.clientId===b.clientId&&a.role===b.role);
}
function parts(ms:number,zone:string){
 const p=new Intl.DateTimeFormat("en-CA",{timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).formatToParts(ms);
 const get=(name:string)=>p.find(x=>x.type===name)?.value??"";
 return get("year")+"-"+get("month")+"-"+get("day")+"T"+get("hour")+":"+get("minute")+":"+get("second");
}
export function salonLocalDate(zone:string,now=Date.now()){return parts(now,zone).slice(0,10);}
export function salonNextDate(date:string,days:number):string{
 const ms=Date.parse(date+"T00:00:00.000Z");
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,10)!==date)throw new Error("Choose a valid calendar date.");
 return new Date(ms+days*86400000).toISOString().slice(0,10);
}
/** Convert a wall-clock time using branch timezone, not the device timezone.
 * Reject ambiguous/nonexistent DST times rather than guessing. */
export function salonLocalInstant(date:string,time:string,zone:string):string{
 salonNextDate(date,0);
 if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))throw new Error("Choose a valid appointment time.");
 const wanted=date+"T"+time+":00",wall=Date.parse(wanted+"Z"),matches=new Set<number>();
 for(let h=-36;h<=36;h+=6){
  const sample=wall+h*3600000;
  const offset=Date.parse(parts(sample,zone)+"Z")-sample;
  const candidate=wall-offset;
  if(parts(candidate,zone)===wanted)matches.add(candidate);
 }
 if(matches.size!==1)throw new Error("This branch time is ambiguous or unavailable. Choose a different time.");
 return new Date([...matches][0]!).toISOString();
}
export function salonDayRange(date:string,zone:string){return {from:salonLocalInstant(date,"00:00",zone),to:salonLocalInstant(salonNextDate(date,1),"00:00",zone)};}
export function salonDraft(input:{bookingId:string;staffId:string;chairCode:string;serviceLabel:string;date:string;start:string;duration:number;zone:string}):SalonBookingDraft{
 const chairCode=input.chairCode.trim().toUpperCase(),serviceLabel=input.serviceLabel.trim();
 if(!isId(input.bookingId)||!isId(input.staffId)||!text(chairCode,32)||!(/^[A-Z0-9]+(?:[- ][A-Z0-9]+)*$/).test(chairCode)||!text(serviceLabel,160)||!Number.isInteger(input.duration)||input.duration<5||input.duration>720)throw new Error("Choose staff, a valid chair code, service and duration (5–720 minutes).");
 const startsAt=salonLocalInstant(input.date,input.start,input.zone),endsAt=new Date(Date.parse(startsAt)+input.duration*60000).toISOString();
 return {bookingId:input.bookingId,staffId:input.staffId,chairCode,serviceLabel,startsAt,endsAt};
}
export function salonRecoveryKey(accountId:string,a:SalonActor){return "tradeos.salon.pending.v1:"+JSON.stringify([accountId,a.businessId,a.branchId,a.staffId,a.clientId,a.role]);}
export function decodeSalonRecovery(raw:string|null,key:string):SalonRequest|null{
 if(raw===null)return null;
 const bad=()=>{throw new Error("Unconfirmed appointment recovery is invalid. Contact support before recording another change.");};
 if(raw.length>6000)return bad();
 let v:unknown;try{v=JSON.parse(raw);}catch{return bad();}
 if(!plain(v)||!only(v,["key","request"])||v.key!==key||!plain(v.request)||!plain(v.request.body))return bad();
 const r=v.request,b=r.body as Record<string,unknown>;
 if(r.method==="POST"){
  if(!only(r,["method","body"])||!only(b,["bookingId","staffId","chairCode","serviceLabel","startsAt","endsAt"])||!isId(b.bookingId)||!isId(b.staffId)||!text(b.chairCode,32)||!(/^[A-Z0-9]+(?:[- ][A-Z0-9]+)*$/).test(b.chairCode)||!text(b.serviceLabel,160)||!instant(b.startsAt)||!instant(b.endsAt))return bad();
  const duration=(Date.parse(b.endsAt)-Date.parse(b.startsAt))/60000;if(!Number.isInteger(duration)||duration<5||duration>720)return bad();
 }else if(r.method==="PATCH"){
  if(!only(r,["method","bookingId","body"])||!isId(r.bookingId)||!only(b,["commandId","expectedRevision","action","reason"])||!isId(b.commandId)||typeof b.expectedRevision!=="number"||!Number.isInteger(b.expectedRevision)||b.expectedRevision<0||b.expectedRevision>1)return bad();
  if(b.action==="CANCEL"||b.action==="NO_SHOW"){if(!text(b.reason,500))return bad();}
  else if((b.action!=="START"&&b.action!=="COMPLETE")||b.reason!==undefined)return bad();
 }else return bad();
 return r as unknown as SalonRequest;
}
export function saveSalonRecovery(storage:Pick<Storage,"getItem"|"setItem">,key:string,r:SalonRequest){
 const raw=JSON.stringify({key,request:r});decodeSalonRecovery(raw,key);
 const prior=storage.getItem(key);if(prior!==null&&prior!==raw)throw new Error("Another appointment change is awaiting confirmation.");
 storage.setItem(key,raw);if(storage.getItem(key)!==raw)throw new Error("Appointment recovery could not be saved.");
}
export function clearSalonRecovery(storage:Pick<Storage,"getItem"|"removeItem">,key:string,r:SalonRequest){
 if(storage.getItem(key)!==JSON.stringify({key,request:r}))throw new Error("Appointment recovery changed before confirmation.");
 storage.removeItem(key);if(storage.getItem(key)!==null)throw new Error("Appointment recovery could not be cleared.");
}
export function confirmSalonResponse(request:SalonRequest,value:unknown,a:SalonActor){
 const response=value as {booking?:SalonBooking;event?:SalonBookingEvent;replayed?:boolean}|null,b=response?.booking;
 const bad=()=>{throw new Error("Appointment confirmation could not be verified.");};
 if(!b||b.businessId!==a.businessId||b.branchId!==a.branchId||!Number.isInteger(b.revision)||b.revision<0||b.revision>2||!Array.isArray(b.events)||b.events.length!==b.revision||typeof response?.replayed!=="boolean")return bad();
 if(request.method==="POST"){
  const d=request.body;
  if(b.bookingId!==d.bookingId||b.createdByStaffId!==a.staffId||b.staffId!==d.staffId||b.chairCode!==d.chairCode||b.serviceLabel!==d.serviceLabel||b.startsAt!==d.startsAt||b.endsAt!==d.endsAt||(!response.replayed&&(b.state!=="BOOKED"||b.revision!==0)))return bad();
 }else{
  const d=request.body,expected={START:"IN_SERVICE",COMPLETE:"COMPLETED",CANCEL:"CANCELLED",NO_SHOW:"NO_SHOW"}[d.action];
  const matches=(e:SalonBookingEvent|undefined)=>Boolean(e&&e.commandId===d.commandId&&e.actorStaffId===a.staffId&&e.action===d.action&&e.revision===d.expectedRevision+1&&e.reason===(d.reason??null)&&e.state===expected);
  if(b.bookingId!==request.bookingId||!matches(response.event)||!b.events.some(matches)||b.revision<d.expectedRevision+1||(!response.replayed&&(b.state!==expected||b.revision!==d.expectedRevision+1)))return bad();
 }
 return {booking:b,replayed:response.replayed};
}
