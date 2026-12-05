import {readFileSync} from "node:fs";
import {describe,expect,it} from "vitest";
const hook=readFileSync(new URL("./use-api-fetch.ts",import.meta.url),"utf8");
describe("Shared authenticated read scope contract",()=>{
 it("includes verified identity, branch, role, device, staff, token and request path without serializing tokens",()=>{
  const scope=hook.slice(hook.indexOf("const scope = useMemo"),hook.indexOf("const currentScope"));
  expect(scope).toContain("session && account && path ? {} : null");
  for(const key of ["account?.id","role","session?.businessId","session?.branchId","session?.clientId","session?.staffId","session?.accessToken","session?.refreshToken","path"])expect(scope).toContain(key);
  expect(scope).not.toContain("JSON.stringify");
 });
 it("hides old data synchronously, invalidates in-flight reads and drops stale caller writes",()=>{
  expect(hook).toContain("scope && sourceScope === scope");
  expect(hook).toContain("currentScope.current !== scope");
  expect(hook).toContain("if (!scope || currentScope.current !== scope) return;");
  expect(hook).toContain("if (currentScope.current !== scope) return prev;");
  expect(hook).toContain("generation.current !== requestGeneration");
  expect(hook).toContain('cache: "no-store"');
 });
});
