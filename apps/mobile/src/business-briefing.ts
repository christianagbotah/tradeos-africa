import type {BusinessBriefingRange} from "@tradeos/contracts";
export { validBriefing, formatBriefingEvidence } from "@tradeos/contracts";
export const BRIEFING_RANGES:readonly {value:BusinessBriefingRange;label:string}[]=[{value:"today",label:"Today"},{value:"week",label:"Week"},{value:"month",label:"Month"}];

import type {MobileAppSnapshot} from "./app-model";
import {canBrowseStock} from "./catalog-workspace";
import {canReadCustomers} from "./customer-directory";
import {canManageSuppliers} from "./supplier-workspace";
import {canReadFinance} from "./finance-workspace";
import {canReadReports} from "./report-workspace";
import {canReadSalesHistory} from "./sales-history";

export type BriefingDestination="catalog"|"inventory"|"customers"|"suppliers"|"finance"|"reports"|"sales";
const briefingRoles=new Set(["OWNER","ADMIN","MANAGER","ACCOUNTANT"]);
export function briefingDestination(href:unknown,role:string):{screen:BriefingDestination;label:string}|null{
 if(!briefingRoles.has(role))return null;
 switch(href){
  case "/catalog":return canBrowseStock(role)?{screen:"catalog",label:"Review catalog and prices"}:null;
  case "/inventory":return canBrowseStock(role)?{screen:"inventory",label:"Review inventory"}:null;
  case "/customers":return canReadCustomers(role)?{screen:"customers",label:"Review customer balances"}:null;
  case "/purchases":return canManageSuppliers(role)?{screen:"suppliers",label:"Review suppliers and purchases"}:null;
  case "/cashbook":return canReadFinance(role)?{screen:"finance",label:"Review cashbook and expenses"}:null;
  case "/reports":return canReadReports(role)?{screen:"reports",label:"Review financial reports"}:null;
  case "/returns":return canReadSalesHistory(role)?{screen:"sales",label:"Review sales and returns"}:null;
  default:return null;
 }
}
/** Scope identity includes the membership record, not just its role or staff id.
 * Offline users may see the unavailable briefing message, but cannot navigate.
 */
export function briefingScopeKey(state:MobileAppSnapshot):string|null{
 const b=state.bootstrap;
 if(state.phase!=="READY"||b?.status!=="READY"||!briefingRoles.has(b.membership.role)||
    b.membership.businessId!==b.business.id||b.membership.businessStatus!=="ACTIVE"||
    b.business.status!=="ACTIVE"||b.branch.active!==true)return null;
 return JSON.stringify([b.user.id,b.business.id,b.branch.id,b.membership.id,b.membership.staffId,b.membership.role,b.business.currencyCode]);
}
export function briefingActorKey(state:MobileAppSnapshot):string|null{
 return state.online===true?briefingScopeKey(state):null;
}
/** The current live model is checked again when an old button callback fires.
 * This selects a screen only; no transaction is created by a recommendation.
 */
export function resolveBriefingNavigation(state:MobileAppSnapshot,expectedActor:string|null,href:unknown):BriefingDestination|null{
 if(!expectedActor||briefingActorKey(state)!==expectedActor||state.checkoutBusy||state.syncing||state.bootstrap?.status!=="READY")return null;
 return briefingDestination(href,state.bootstrap.membership.role)?.screen??null;
}
