import type {BusinessNotificationItem,BusinessNotificationsResponse} from "./business-notifications.js";
export type PulseFilter="ALL"|"UNREAD"|"PRIORITY";
export const PULSE_FILTERS:readonly PulseFilter[]=["ALL","UNREAD","PRIORITY"];
export function isPriorityNotice(n:BusinessNotificationItem){return n.kind==="APPROVAL"||n.severity==="HIGH"||n.severity==="CRITICAL";}
export function filterPulse(items:readonly BusinessNotificationItem[],filter:PulseFilter){
 return items.filter(n=>filter==="ALL"||(filter==="UNREAD"?n.readAt===null:isPriorityNotice(n)));
}
/** Validate the bounded server inbox before displaying or acting on its evidence. */
export function validatePulse(input:unknown,businessId:string,branchId:string,owner:boolean):input is BusinessNotificationsResponse{
 if(!input||typeof input!=="object")return false;
 const o=input as BusinessNotificationsResponse;
 if(o.businessId!==businessId||o.branchId!==branchId||typeof o.generatedAt!=="string"||!Number.isFinite(Date.parse(o.generatedAt))||typeof o.truncated!=="boolean"||!Array.isArray(o.notifications)||o.notifications.length>100||(o.truncated&&o.notifications.length!==100)||!Number.isSafeInteger(o.unreadCount))return false;
 const seen=new Set<string>();
 for(const n of o.notifications){
  if(!n||typeof n.id!=="string"||!n.id||!["ATTENTION","APPROVAL"].includes(n.kind)||(!owner&&n.kind==="APPROVAL")||!["INFO","LOW","MEDIUM","HIGH","CRITICAL"].includes(n.severity)||typeof n.title!=="string"||typeof n.summary!=="string"||typeof n.occurredAt!=="string"||!Number.isFinite(Date.parse(n.occurredAt))||(n.readAt!==null&&(typeof n.readAt!=="string"||!Number.isFinite(Date.parse(n.readAt))))||!["/inventory","/reports","/dashboard"].includes(n.href))return false;
  const key=n.kind+":"+n.id;if(seen.has(key))return false;seen.add(key);
 }
 return o.unreadCount===o.notifications.filter(n=>n.readAt===null).length;
}
export function summarizePulse(inbox:BusinessNotificationsResponse){
 return {unread:inbox.unreadCount,priority:inbox.notifications.filter(isPriorityNotice).length,approvals:inbox.notifications.filter(n=>n.kind==="APPROVAL").length,truncated:inbox.truncated};
}
