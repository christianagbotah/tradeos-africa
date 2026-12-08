import {describe,expect,it} from "vitest";
import {validBriefing,formatBriefingEvidence,briefingDestination,briefingActorKey,briefingScopeKey,resolveBriefingNavigation} from "./business-briefing";
import type {MobileAppSnapshot} from "./app-model";
const fixture={businessId:"business",branchId:"branch",currencyCode:"GHS",range:"today",engine:"DETERMINISTIC_HEALTH_V1",generatedAt:"2026-11-30T10:00:01.000Z",period:{timezone:"Africa/Accra",from:"2026-11-30T00:00:00.000Z",to:"2026-11-30T10:00:00.000Z"},dataQuality:"LIMITED",dataQualityMessage:"Early indications",health:{headline:"Recorded activity",confidence:"LOW",status:"WATCH",score:45},metrics:{netRevenueMinor:2000,grossProfitMinor:800,expenseMinor:900,operatingProfitMinor:-100,cashBalanceMinor:1000,receivablesMinor:0,netCashMovementMinor:100,payablesMinor:500,salesCount:2,returnCount:0},actions:[],signals:[],inventorySnapshotAt:"2026-11-30T10:00:00.000Z",inventorySnapshotAligned:true};
const valid=(v:unknown)=>validBriefing(v,"business","branch","GHS","today");
describe("Native briefing boundary",()=>{
 it("accepts canonical deterministic branch report",()=>expect(valid(fixture)).toBe(true));
 it("rejects stale or foreign scope and malformed data",()=>{
 for(const patch of [{businessId:"other"},{branchId:"other"},{currencyCode:"USD"},{range:"week"},{engine:"UNVERIFIED"},{period:{timezone:"invalid"}},{generatedAt:"unknown"},{metrics:{...fixture.metrics,cashBalanceMinor:NaN}},{actions:[null]},{health:null},{health:{...fixture.health,confidence:"CERTAIN"}},{period:{...fixture.period,to:fixture.period.from}},{period:{...fixture.period,to:"2026-12-01T10:00:00Z"}},{period:{...fixture.period,from:"invalid"}},{dataQuality:"INSUFFICIENT",actions:[{code:"x",title:"x",reason:"x",action:"x"}]}])expect(valid({...fixture,...patch})).toBe(false);
 });
});

describe("Native briefing evidence and activity",()=>{
 const evidence={key:"profit",label:"Operating profit",unit:"MINOR" as const,value:-100};
 const action={code:"loss",title:"Review profit",reason:"Recorded loss",action:"Review prices",priority:"HIGH",area:"PRICING",href:"/catalog",evidence:[evidence]};
 it("accepts canonical supporting evidence and rejects invalid evidence or duplicate identities",()=>{
  expect(valid({...fixture,actions:[action]})).toBe(true);
  for(const patch of [{priority:"UNKNOWN"},{href:"//external.invalid"},{href:"/\\external.invalid"},{href:"/settings"},{area:"UNKNOWN"},{evidence:null},{evidence:[{...evidence,value:NaN}]},{evidence:[{...evidence,value:1.2}]},{evidence:[{...evidence,unit:"DOLLARS"}]},{evidence:[evidence,evidence]}])expect(valid({...fixture,actions:[{...action,...patch}]})).toBe(false);
  expect(valid({...fixture,actions:[action,action]})).toBe(false);
  expect(valid({...fixture,metrics:{...fixture.metrics,salesCount:-1}})).toBe(false);
  expect(valid({...fixture,metrics:{...fixture.metrics,payablesMinor:Infinity}})).toBe(false);
  expect(valid({...fixture,health:{...fixture.health,score:101}})).toBe(false);
  expect(valid({...fixture,signals:[{code:"x",severity:"UNKNOWN",title:"x",message:"x",evidence:[]}]})).toBe(false);
  expect(valid({...fixture,dataQuality:"INSUFFICIENT",health:{...fixture.health,status:"INSUFFICIENT_DATA",score:null},actions:[],signals:[]})).toBe(true);
 });
 it("formats canonical evidence units without converting percentages twice",()=>{
  expect(formatBriefingEvidence(evidence,"GHS")).toBe("₵ -1.00");
  expect(formatBriefingEvidence({...evidence,value:1234},"UGX")).toBe("USh 1,234");
  expect(formatBriefingEvidence({...evidence,value:1234},"TND")).toBe("DT 1.234");
  expect(formatBriefingEvidence({...evidence,unit:"PERCENT",value:12.5},"GHS")).toBe("12.5%");
  expect(formatBriefingEvidence({...evidence,unit:"MONTHS",value:2.5},"GHS")).toBe("2.5 months");
  expect(formatBriefingEvidence({...evidence,unit:"RATIO",value:1.25},"GHS")).toBe("1.25×");
  expect(formatBriefingEvidence({...evidence,unit:"COUNT",value:1200},"GHS")).toBe("1,200");
 });
});

describe("Native briefing action navigation",()=>{
 const state:MobileAppSnapshot={phase:"READY",bootstrap:{status:"READY",user:{id:"user",displayName:"Synthetic",email:null,phoneE164:null},membership:{id:"m",businessId:"business",businessName:"Shop",businessType:"RETAIL_HARDWARE",businessStatus:"ACTIVE",role:"OWNER",staffId:"staff"},business:{id:"business",name:"Shop",businessType:"RETAIL_HARDWARE",countryCode:"GH",currencyCode:"GHS",timezone:"Africa/Accra",status:"ACTIVE"},branch:{id:"branch",name:"Main",code:"MAIN",timezone:"Africa/Accra",active:true},queue:{pending:0,blocked:0,failed:0}},error:null,online:true,syncing:false,view:"SELL",commerce:null,commerceLoading:false,cart:[],paymentMethod:"CASH",checkoutBusy:false,saleNotice:null};
 it("maps every allowed recommendation to an existing read workspace, not an external URL",()=>{
  const mappings=[["/catalog","catalog"],["/inventory","inventory"],["/customers","customers"],["/purchases","suppliers"],["/cashbook","finance"],["/reports","reports"],["/returns","sales"]];
  for(const role of ["OWNER","ADMIN","MANAGER","ACCOUNTANT"])for(const [href,screen] of mappings)expect(briefingDestination(href,role)?.screen).toBe(screen);
  for(const href of ["https://outside.test","//outside.test","/catalog?businessId=other","/catalog/../settings","/settings","/cashbook#transfer","/catalog/","/admin",null])expect(briefingDestination(href,"OWNER")).toBeNull();
  for(const role of ["CASHIER","POS_ATTENDANT","STAFF","INVENTORY","VIEWER","UNKNOWN"])expect(briefingDestination("/cashbook",role)).toBeNull();
 });
 it("rejects stale actor, role, branch, offline and busy callbacks",()=>{
  const key=briefingActorKey(state);
  expect(resolveBriefingNavigation(state,key,"/customers")).toBe("customers");
  expect(resolveBriefingNavigation(state,null,"/customers")).toBeNull();
  expect(briefingScopeKey({...state,online:false})).toBe(briefingScopeKey(state));
  expect(briefingActorKey({...state,online:false})).toBeNull();
  for(const patch of [{online:false},{checkoutBusy:true},{syncing:true},{phase:"BOOTING" as const},{bootstrap:null}])expect(resolveBriefingNavigation({...state,...patch},key,"/customers")).toBeNull();
  const b=state.bootstrap;if(b?.status!=="READY")throw Error("fixture");
  for(const bootstrap of [{...b,user:{...b.user,id:"other"}},{...b,branch:{...b.branch,id:"other"}},{...b,membership:{...b.membership,id:"replacement"}},{...b,membership:{...b.membership,businessId:"other"}},{...b,branch:{...b.branch,active:false}},{...b,membership:{...b.membership,staffId:"other"}},{...b,membership:{...b.membership,role:"MANAGER" as const}},{...b,business:{...b.business,currencyCode:"USD"}}])expect(resolveBriefingNavigation({...state,bootstrap},key,"/customers")).toBeNull();
 });
});
