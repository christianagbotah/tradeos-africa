import {describe,it,expect} from "vitest";
import {credentialSaveBlock,smsTestBlock,normalizeGhanaTestNumber} from "./provider-action-readiness";
import {readFileSync} from "node:fs";
const ready={online:true,busy:false,vaultReady:true,canManage:true,saved:true,number:"0241234567",consent:true,password:"fixture-password"};
describe("provider credential form readiness",()=>{
 it("allows a complete save and explains saved secret replacement",()=>{
  const form={online:true,busy:false,vaultReady:true,missingFields:[],password:"fixture",alreadySaved:false};
  expect(credentialSaveBlock(form)).toBeNull();
  expect(credentialSaveBlock({...form,missingFields:["SMS Client Secret"],alreadySaved:true})).toContain("Your credentials are saved");
  expect(credentialSaveBlock({...form,password:""})).toContain("password");
 });
 it("allows Ghana number formats, rejects incomplete and foreign numbers",()=>{
  for(const number of ["0241234567","+233 24 123 4567","233241234567","(024) 123-4567"])expect(normalizeGhanaTestNumber(number)).toBe("233241234567");
  for(const number of ["0241","+234241234567","02412345678","abc"])expect(normalizeGhanaTestNumber(number)).toBeNull();
 });
 it("enables the test independently of the saved secret and credential password",()=>{
  expect(smsTestBlock(ready)).toBeNull();
  expect(smsTestBlock({...ready,consent:false})).toContain("Tick");
  expect(smsTestBlock({...ready,password:""})).toContain("this test section");
  expect(smsTestBlock({...ready,number:"024"})).toContain("complete");
  expect(smsTestBlock({...ready,busy:true})).not.toBeNull();
  expect(smsTestBlock({...ready,saved:false})).not.toBeNull();
  expect(smsTestBlock({...ready,vaultReady:false})).not.toBeNull();
  expect(smsTestBlock({...ready,canManage:false})).not.toBeNull();
  expect(smsTestBlock({...ready,online:false})).not.toBeNull();
 });
 it("binds the displayed reasons to the same action guards, with separate test password",()=>{
  const read=(name:string)=>readFileSync(new URL(name,import.meta.url),"utf8");
  const sms=read("./sms-provider-panel.tsx");
  expect(sms).toContain('id="hubtel-sms-test-password"');
  expect(sms).toContain("currentPassword:testPassword");
  expect(sms).toContain("disabled={Boolean(testBlock)}");
  expect(sms).toContain("if(!businessId||testBlock||actionLock.current)return");
  for(const path of ["./sms-provider-panel.tsx","./gateway-merchant-connection-panel.tsx","./gateway-connections-panel.tsx"])expect(read(path)).toContain("disabled={Boolean(saveBlock)}");
 });
});
