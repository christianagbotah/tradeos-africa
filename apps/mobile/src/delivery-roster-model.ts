import type {DeliveryAvailability,DeliveryRider,StaffDirectoryItem,DeliveryVehicleType} from "@tradeos/contracts";
export type RiderDraft={staffId:string;expectedRevision:number;vehicleType:DeliveryVehicleType;serviceArea:string;enabled:boolean};
export function eligibleDeliveryStaff(staff:StaffDirectoryItem[],riders:DeliveryRider[]){
 const enrolled=new Set(riders.map(r=>r.staffId));
 return staff.filter(s=>s.role==="STAFF"&&s.active&&s.access.membershipStatus==="ACTIVE"&&!enrolled.has(s.id));
}
export function riderDraft(r?:DeliveryRider):RiderDraft{
 return r?{staffId:r.staffId,expectedRevision:r.revision,vehicleType:r.vehicleType,serviceArea:r.serviceArea,enabled:r.enabled}:{staffId:"",expectedRevision:0,vehicleType:"MOTORBIKE",serviceArea:"",enabled:true};
}
export function effectiveDuty(r:DeliveryRider,now:number):DeliveryAvailability{
 if(!r.eligible||!r.enabled)return "OFF_DUTY";
 if(r.availability==="AVAILABLE"&&(!r.availabilityExpiresAt||!(Date.parse(r.availabilityExpiresAt)>now)))return "OFF_DUTY";
 return r.availability;
}
export function canSaveRider(d:RiderDraft,eligible:StaffDirectoryItem[],riders:DeliveryRider[]){
 if(!d.staffId||!d.serviceArea.trim()||d.serviceArea.trim().length>100)return false;
 if(!d.expectedRevision)return d.enabled&&eligible.some(s=>s.id===d.staffId);
 const r=riders.find(x=>x.staffId===d.staffId&&x.revision===d.expectedRevision);
 return !!r&&(!d.enabled||r.eligible);
}
