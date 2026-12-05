// @vitest-environment happy-dom
import {afterEach,describe,expect,it,vi} from "vitest";
afterEach(()=>{localStorage.clear();vi.unstubAllEnvs();vi.resetModules();});
describe("Desktop production runtime initialization",()=>{
 it("coalesces concurrent default factory calls and retains one installation key",async()=>{
  vi.stubEnv("VITE_TRADEOS_API_BASE_URL","https://example.test");
  const {createDesktopRuntime}=await import("./desktop-runtime-factory.js");
  const [a,b]=await Promise.all([createDesktopRuntime(),createDesktopRuntime()]);
  expect(a.runtime).toBe(b.runtime);expect(a.apiClient).toBe(b.apiClient);
  const key=localStorage.getItem("tradeos.desktop.device.v1");
  expect(key).toMatch(/^desktop-/);
  expect((await createDesktopRuntime()).runtime).toBe(a.runtime);
  expect(localStorage.getItem("tradeos.desktop.device.v1")).toBe(key);
 });
});
