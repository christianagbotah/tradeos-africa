import {test} from "vitest";
import assert from "node:assert/strict";
import {preparationDraft,NEXT_PREPARATION_ACTION} from "./kitchen-workspace-model";
const row={id:"line-1",name:" Waakye ",quantity:"2",station:"KITCHEN" as const,modifiers:"No pepper, Extra gari",allergyNote:"Peanut allergy"};
test("preserves explicit station, whole portions and preparation notes",()=>{
  assert.deepEqual(preparationDraft(" R-1 "," 001 ",[row]),{orderReference:"R-1",pickupNumber:"001",lines:[{id:"line-1",name:"Waakye",quantity:2,station:"KITCHEN",modifiers:["No pepper","Extra gari"],allergyNote:"Peanut allergy"}]});
});
test("rejects incomplete or unsupported preparation drafts",()=>{
  for(const bad of [{...row,name:""},{...row,quantity:"0"},{...row,quantity:"1.5"},{...row,quantity:"1e2"},{...row,quantity:"1001"}])assert.throws(()=>preparationDraft("R-1","001",[bad]));
  assert.throws(()=>preparationDraft("R-1","001",[row,row]));
  assert.throws(()=>preparationDraft("","001",[row]));
});
test("offers only the next preparation action and never a payment action",()=>{
  assert.deepEqual(NEXT_PREPARATION_ACTION,{NEW:"ACCEPT",ACCEPTED:"START",PREPARING:"READY",READY:"SERVE"});
  assert.equal(NEXT_PREPARATION_ACTION.SERVED,undefined);
});
