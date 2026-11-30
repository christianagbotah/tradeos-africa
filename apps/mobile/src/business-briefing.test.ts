import {describe,expect,it} from "vitest";
import {validBriefing} from "./business-briefing";
const fixture={businessId:"business",branchId:"branch",currencyCode:"GHS",range:"today",engine:"DETERMINISTIC_HEALTH_V1",generatedAt:"2026-11-30T10:00:01.000Z",period:{timezone:"Africa/Accra",from:"2026-11-30T00:00:00.000Z",to:"2026-11-30T10:00:00.000Z"},dataQuality:"LIMITED",dataQualityMessage:"Early indications",health:{headline:"Recorded activity",confidence:"LOW"},metrics:{netRevenueMinor:2000,operatingProfitMinor:-100,cashBalanceMinor:1000,receivablesMinor:0},actions:[],inventorySnapshotAligned:true};
const valid=(v:unknown)=>validBriefing(v,"business","branch","GHS","today");
describe("Native briefing boundary",()=>{
 it("accepts canonical deterministic branch report",()=>expect(valid(fixture)).toBe(true));
 it("rejects stale or foreign scope and malformed data",()=>{
 for(const patch of [{businessId:"other"},{branchId:"other"},{currencyCode:"USD"},{range:"week"},{engine:"UNVERIFIED"},{period:{timezone:"invalid"}},{generatedAt:"unknown"},{metrics:{...fixture.metrics,cashBalanceMinor:NaN}},{actions:[null]},{health:null},{health:{...fixture.health,confidence:"CERTAIN"}},{period:{...fixture.period,to:fixture.period.from}},{period:{...fixture.period,to:"2026-12-01T10:00:00Z"}},{period:{...fixture.period,from:"invalid"}},{dataQuality:"INSUFFICIENT",actions:[{code:"x",title:"x",reason:"x",action:"x"}]}])expect(valid({...fixture,...patch})).toBe(false);
 });
});
