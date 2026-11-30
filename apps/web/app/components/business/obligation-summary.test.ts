import {describe,it,expect} from "vitest";
import {summarizeListedObligations} from "@tradeos/contracts";
const now=Date.parse("2026-11-30T10:00:00Z");
const row={id:"one",originalMinor:1000,openMinor:600,dueAt:"2026-11-29T10:00:00Z"};
describe("Listed account obligations",()=>{
 it("separates due amounts without counting closed items",()=>{
  expect(summarizeListedObligations([row,{...row,id:"two",openMinor:300,dueAt:"2026-11-30T10:00:00Z"},{...row,id:"three",openMinor:0}],now)).toEqual({openMinor:900,pastDueMinor:600,openCount:2,pastDueCount:1});
 });
 it("rejects duplicate, malformed or unsafe monetary evidence",()=>{
  for(const input of [[row,row],[{...row,openMinor:-1}],[{...row,openMinor:1001}],[{...row,dueAt:"unknown"}],[{...row,openMinor:1.5}],[{...row,openMinor:Number.MAX_SAFE_INTEGER,originalMinor:Number.MAX_SAFE_INTEGER},{...row,id:"two"}],null])expect(summarizeListedObligations(input,now)).toBeNull();
 });
});
