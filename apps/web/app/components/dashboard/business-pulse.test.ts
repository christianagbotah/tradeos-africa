import {describe,it,expect} from "vitest";
import {validatePulse,filterPulse,summarizePulse,type BusinessNotificationsResponse} from "@tradeos/contracts";
const i:BusinessNotificationsResponse={businessId:"b",branchId:"r",generatedAt:"2026-11-30T10:00:00Z",unreadCount:1,truncated:false,notifications:[{id:"a",kind:"ATTENTION",severity:"LOW",title:"Low",summary:"Recorded",occurredAt:"2026-11-30T09:00:00Z",readAt:null,href:"/reports"},{id:"b",kind:"APPROVAL",severity:"HIGH",title:"Review",summary:"Recorded",occurredAt:"2026-11-30T09:00:00Z",readAt:"2026-11-30T09:30:00Z",href:"/dashboard"}]};
describe("Business Pulse",()=>{
 it("keeps read approvals in the priority queue",()=>{expect(validatePulse(i,"b","r",true)).toBe(true);expect(filterPulse(i.notifications,"UNREAD").map(x=>x.id)).toEqual(["a"]);expect(filterPulse(i.notifications,"PRIORITY").map(x=>x.id)).toEqual(["b"]);expect(summarizePulse(i)).toEqual({unread:1,priority:1,approvals:1,truncated:false});});
 it("rejects invalid scope, counts, permissions and routes",()=>{for(const [v,owner] of [[i,false],[{...i,branchId:"other"},true],[{...i,unreadCount:2},true],[{...i,truncated:true},true],[{...i,notifications:[{...i.notifications[0],href:"https://example.com"}]},true],[{...i,notifications:[i.notifications[0],i.notifications[0]],unreadCount:2},true]] as const)expect(validatePulse(v,"b","r",owner)).toBe(false);});
});
