import type {BusinessBriefingRange} from "@tradeos/contracts";
export { validBriefing, formatBriefingEvidence } from "@tradeos/contracts";
export const BRIEFING_RANGES:readonly {value:BusinessBriefingRange;label:string}[]=[{value:"today",label:"Today"},{value:"week",label:"Week"},{value:"month",label:"Month"}];
