import {describe,it,expect} from "vitest";
import {AsyncQueueSnapshotStorage,MemoryStringStorage,QueueStorageCorruptError} from "./desktop-persistence.js";
const key="tradeos.desktop.queue.v1",at="2026-12-01T00:00:00Z";
const mutation={clientId:"device",clientMutationId:"original",businessId:"11111111-1111-4111-8111-111111111111",branchId:"22222222-2222-4222-8222-222222222222",mutationType:"SALE_CREATE",occurredAt:at,payload:{}};
describe("Desktop durable queue storage",()=>{
 it("preserves unique valid original IDs through storage roundtrip",async()=>{
  const storage=new MemoryStringStorage(),queue=new AsyncQueueSnapshotStorage(storage);
  expect(await queue.load()).toBeNull();
  await queue.save({pending:[mutation],failed:[]});
  expect(await queue.load()).toEqual({pending:[mutation],failed:[]});
  await queue.save({pending:[],failed:[{mutation,result:{clientMutationId:mutation.clientMutationId,status:"REJECTED",serverReceivedAt:at},failedAt:at}]});
  expect((await queue.load())?.failed[0]?.mutation.clientMutationId).toBe("original");
 });
 it("fails closed without replacing malformed data, duplicate IDs or mismatched rejected evidence",async()=>{
  const failed={mutation,result:{clientMutationId:"wrong",status:"REJECTED",serverReceivedAt:at},failedAt:at};
  for(const raw of ["","{",JSON.stringify({pending:[mutation,mutation],failed:[]}),JSON.stringify({pending:[],failed:[failed]}),JSON.stringify({pending:[mutation],failed:[{...failed,result:{...failed.result,clientMutationId:"original"}}]})]){
   const storage=new MemoryStringStorage();await storage.setItem(key,raw);
   const queue=new AsyncQueueSnapshotStorage(storage);
   await expect(queue.load()).rejects.toBeInstanceOf(QueueStorageCorruptError);
   await expect(queue.save({pending:[],failed:[]})).rejects.toBeInstanceOf(QueueStorageCorruptError);
   expect(await storage.getItem(key)).toBe(raw);
  }
 });
});
