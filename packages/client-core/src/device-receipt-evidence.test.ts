import {describe,it,expect} from "vitest";
import {parseDeviceReceiptEvidence} from "@tradeos/contracts";
const base={businessId:"business",branchId:"branch",generatedAt:"2026-12-01T00:00:00Z",canReplay:false,canDiscard:false,items:[{clientMutationId:"original",receiptStatus:"APPLIED",mutationType:"SALE_CREATE",receivedAt:"2026-12-01T00:00:00Z"}]};
describe("Device receipt metadata validation",()=>{
 it("accepts exact scope and original ordered references, strips extra fields",()=>{
  expect(parseDeviceReceiptEvidence({...base,items:[{...base.items[0],private:"hidden"}]},"business","branch",["original"])).toEqual(base);
 });
 it("rejects changed scope, original reference, status and unsafe permissions",()=>{
  for(const raw of [{...base,branchId:"other"},{...base,canReplay:true},{...base,canDiscard:true},{...base,items:[{...base.items[0],clientMutationId:"different"}]},{...base,items:[{...base.items[0],receiptStatus:"NOT_FOUND_ON_DEVICE"}]}])expect(()=>parseDeviceReceiptEvidence(raw,"business","branch",["original"])).toThrow();
 });
});
