// @vitest-environment happy-dom
import {describe,it,expect,afterEach} from "vitest";
import {NativeDesktopStringStorage,migrateLegacyDesktopState} from "./desktop-native-state.js";
import {MemoryStringStorage} from "./desktop-persistence.js";
const DEVICE="tradeos.desktop.device.v1",QUEUE="tradeos.desktop.queue.v1",MARKER="tradeos.desktop.native-state-migrated.v1",SECRET="tradeos.desktop.session.v1";
afterEach(()=>localStorage.clear());
describe("Desktop native state migration",()=>{
 it("copies original identity and queue bytes once, without copying or deleting credentials",async()=>{
  const native=new MemoryStringStorage();
  localStorage.setItem(DEVICE,"desktop-original");localStorage.setItem(QUEUE,'{"pending":[],"failed":[]}');localStorage.setItem(SECRET,"test-secret");
  await migrateLegacyDesktopState(native,localStorage);
  expect(await native.getItem(DEVICE)).toBe("desktop-original");
  expect(await native.getItem(QUEUE)).toBe(localStorage.getItem(QUEUE));
  expect(await native.getItem(SECRET)).toBeNull();expect(localStorage.getItem(SECRET)).toBe("test-secret");
  expect(await native.getItem(MARKER)).toBe("1");
  await native.setItem(QUEUE,"newer-native-evidence");
  await migrateLegacyDesktopState(native,localStorage);
  expect(await native.getItem(QUEUE)).toBe("newer-native-evidence");
  expect(localStorage.getItem(QUEUE)).toBe('{"pending":[],"failed":[]}');
 });
 it("does not replace conflicting queue bytes and supports resuming a partial copy",async()=>{
  const native=new MemoryStringStorage();
  localStorage.setItem(DEVICE,"desktop-original");localStorage.setItem(QUEUE,"old-evidence");
  await native.setItem(QUEUE,"different-native-evidence");
  await expect(migrateLegacyDesktopState(native,localStorage)).rejects.toThrow(/conflict/i);
  expect(await native.getItem(DEVICE)).toBeNull();expect(await native.getItem(QUEUE)).toBe("different-native-evidence");
  expect(localStorage.getItem(QUEUE)).toBe("old-evidence");expect(await native.getItem(MARKER)).toBeNull();
  await native.setItem(QUEUE,"old-evidence");
  await migrateLegacyDesktopState(native,localStorage);
  expect(await native.getItem(DEVICE)).toBe("desktop-original");expect(await native.getItem(MARKER)).toBe("1");
 });
 it("copies malformed legacy bytes unchanged instead of treating them as an empty queue",async()=>{
  const native=new MemoryStringStorage();localStorage.setItem(QUEUE,"");
  await migrateLegacyDesktopState(native,localStorage);
  expect(await native.getItem(QUEUE)).toBe("");expect(localStorage.getItem(QUEUE)).toBe("");
 });
 it("awaits native save and rejects credential keys or protected identity deletion",async()=>{
  const data=new Map<string,unknown>();let saves=0;
  const adapter=new NativeDesktopStringStorage({async get<T>(key:string){return data.get(key) as T|undefined;},async set(key,v){data.set(key,v);},async delete(key){return data.delete(key);},async save(){saves++;}});
  await adapter.setItem(DEVICE,"desktop-device");expect(saves).toBe(1);
  expect(await adapter.getItem(DEVICE)).toBe("desktop-device");
  await expect(adapter.removeItem(DEVICE)).rejects.toThrow(/protected/i);
  await expect(adapter.setItem(SECRET,"secret")).rejects.toThrow(/not allowed/i);
  expect(data.has(SECRET)).toBe(false);
 });
});

it("blocks further reads and writes after an uncertain native save",async()=>{
 const data=new Map<string,unknown>();
 const adapter=new NativeDesktopStringStorage({async get<T>(key:string){return data.get(key) as T|undefined;},async set(key,v){data.set(key,v);},async delete(key){return data.delete(key);},async save(){throw Error("Disk write failed");}});
 await expect(adapter.setItem(QUEUE,"unconfirmed")).rejects.toThrow(/durably saved/i);
 await expect(adapter.getItem(QUEUE)).rejects.toThrow(/restart/i);
 await expect(adapter.setItem(QUEUE,"replacement")).rejects.toThrow(/restart/i);
 expect(data.get(QUEUE)).toBe("unconfirmed");
});
