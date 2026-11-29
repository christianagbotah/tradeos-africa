import {describe,expect,it} from "vitest";
import type {DeliveryRider,StaffDirectoryItem} from "@tradeos/contracts";
import {canSaveRider,effectiveDuty,eligibleDeliveryStaff,riderDraft} from "./delivery-roster-model";
const staff=(id:string,role:StaffDirectoryItem["role"]="STAFF",active=true,membershipStatus:StaffDirectoryItem["access"]["membershipStatus"]="ACTIVE"):StaffDirectoryItem=>({id,businessId:"business",displayName:id,email:null,phone:null,role,active,createdAt:"",updatedAt:"",access:{membershipId:"membership",userId:"user",membershipStatus,invitationId:null,invitationStatus:null,invitationExpiresAt:null}});
const rider:DeliveryRider={id:"rider",staffId:"enrolled",displayName:"Rider",vehicleType:"MOTORBIKE",serviceArea:"Madina",enabled:true,eligible:true,availability:"AVAILABLE",availabilityExpiresAt:"2026-11-28T12:30:00Z",revision:2,updatedAt:""};
describe("delivery roster editor",()=>{
 it("offers active enrolled-account staff who are not already rostered",()=>{
  expect(eligibleDeliveryStaff([staff("ok"),staff("enrolled"),staff("cashier","CASHIER"),staff("inactive","STAFF",false),staff("pending","STAFF",true,null),staff("suspended","STAFF",true,"SUSPENDED")],[rider]).map(x=>x.id)).toEqual(["ok"]);
 });
 it("rejects missing, stale and ineligible selections but allows disabling an inactive rider",()=>{
  const options=[staff("ok")],rows=[rider],fresh={...riderDraft(),staffId:"ok",serviceArea:"Osu"};
  expect(canSaveRider(fresh,options,rows)).toBe(true);
  expect(canSaveRider({...fresh,staffId:"unknown"},options,rows)).toBe(false);
  expect(canSaveRider({...fresh,serviceArea:" "},options,rows)).toBe(false);
  expect(canSaveRider({...riderDraft(rider),expectedRevision:1},options,rows)).toBe(false);
  const inactive={...rider,eligible:false};
  expect(canSaveRider(riderDraft(inactive),options,[inactive])).toBe(false);
  expect(canSaveRider({...riderDraft(inactive),enabled:false},options,[inactive])).toBe(true);
 });
 it("never displays an expired or invalid available timestamp as current duty",()=>{
  const deadline=Date.parse(rider.availabilityExpiresAt!);
  expect(effectiveDuty(rider,deadline-1)).toBe("AVAILABLE");
  expect(effectiveDuty(rider,deadline)).toBe("OFF_DUTY");
  expect(effectiveDuty({...rider,availabilityExpiresAt:"invalid"},deadline-1)).toBe("OFF_DUTY");
  expect(effectiveDuty({...rider,enabled:false},deadline-1)).toBe("OFF_DUTY");
 });
});
