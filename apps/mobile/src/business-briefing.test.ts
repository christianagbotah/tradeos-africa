import {describe,expect,it} from "vitest";
import {validBriefing} from "./business-briefing";
const fixture={businessId:"business",branchId:"branch",currencyCode:"GHS",range:"today",engine:"DETERMINISTIC_HEALTH_V1",generatedAt:"2026-11-30T00:00:00.000Z",period:{timezone:"Africa/Accra"},dataQuality:"LIMITED",dataQualityMessage:"Early indications",health:{headline:"Recorded activity",confidence:"LOW"},metrics:{netRevenueMinor:2000,operatingProfitMinor:-100,cashBalanceMinor:1000,receivablesMinor:0},actions:[],inventorySnapshotAligned:true};
const valid=(v:unknown)=>validBriefing(v,"business","branch","GHS","today");
describe("Native briefing boundary",()=>{
 it("accepts canonical deterministic branch report",()=>expect(valid(fixture)).toBe(true));
 it("rejects stale or foreign scope and malformed data",()=>{
 for(const patch of [{businessId:"other"},{branchId:"other"},{currencyCode:"USD"},{range:"week"},{engine:"UNVERIFIED"},{period:{timezone:"invalid"}},{generatedAt:"unknown"},{metrics:{...fixture.metrics,cashBalanceMinor:NaN}},{actions:[null]},{health:null}])expect(valid({...fixture,...patch})).toBe(false);
 });
});
