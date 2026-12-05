import {describe,expect,it} from "vitest";
import {compareRecordedVersions,summarizeClientCompatibility} from "../src/platform-admin/client-compatibility.js";
const at=new Date("2026-11-30T12:00:00Z");
const release={platform:"ANDROID",release_channel:"STABLE",version:"2.10.0",minimum_supported_version:"2.2.0",rollout_percent:"100",released_at:new Date("2026-11-01T00:00:00Z")};
const device=(app_version:string,count:string,release_channel="STABLE")=>({platform:"ANDROID",release_channel,app_version,count});
const review=(r:typeof release[],d=[device("2.1.9","2"),device("2.2.0","3"),device("2.10.1","4"),device("test","5"),device("1.0.0","6","BETA")])=>summarizeClientCompatibility(r,d,at).find(g=>g.platform==="ANDROID"&&g.channel==="STABLE");
describe("Recorded client compatibility",()=>{
 it("compares numeric triples without lexicographic ordering or coercing build labels",()=>{
  expect(compareRecordedVersions("2.10.0","2.2.0")).toBe(1);
  expect(compareRecordedVersions("2.0.0","2.0.0")).toBe(0);
  expect(compareRecordedVersions("2.0.0","2.0.1")).toBe(-1);
  for(const version of ["2.0","02.0.0","2.0.0-preview","2.0.0+123","test","9007199254740992.0.0"])expect(compareRecordedVersions(version,"2.0.0")).toBeNull();
 });
 it("keeps channels independent and reports unknown versions",()=>{
  expect(review([release])).toMatchObject({decision:"ADVISORY_ONLY",registeredActiveDevices:14,meetsMinimum:7,belowMinimum:2,uncomparable:5,unassessed:0});
  expect(review([])).toMatchObject({decision:"NO_ACTIVE_POLICY",unassessed:14,belowMinimum:0});
  expect(review([release,{...release,version:"2.11.0"}])).toMatchObject({decision:"AMBIGUOUS_ACTIVE_POLICY",unassessed:14});
  expect(review([{...release,rollout_percent:"80"}])).toMatchObject({decision:"ACTIVE_POLICY_REVIEW"});
  expect(review([{...release,minimum_supported_version:"3.0.0"}])).toMatchObject({decision:"INVALID_MINIMUM"});
 });
});
