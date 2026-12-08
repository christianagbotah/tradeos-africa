import {describe,expect,it} from "vitest";
import {AdminSessionFence,adminRequestPath,parseAdminIdentity} from "./admin-session-fence";
const id="11111111-1111-4111-8111-111111111111";
const other="22222222-2222-4222-8222-222222222222";
describe("Administrator request identity fence",()=>{
 it("invalidates in-flight work across sign-out, same-user relogin and role change",()=>{
  const fence=new AdminSessionFence();
  const initial=fence.snapshot();
  fence.establish(id+":BILLING");
  expect(fence.accepts(initial)).toBe(false);
  const first=fence.snapshot();
  fence.establish(id+":BILLING");
  expect(fence.accepts(first)).toBe(true);
  fence.invalidate();
  fence.establish(id+":BILLING");
  expect(fence.accepts(first)).toBe(false);
  const next=fence.snapshot();
  fence.establish(other+":BILLING");
  expect(fence.accepts(next)).toBe(false);
  const same=fence.snapshot();
  fence.establish(other+":SUPPORT");
  expect(fence.accepts(same)).toBe(false);
 });
 it("requires matching session and role metadata and restricts privileged fetch paths",()=>{
  const user={id,email:"test@example.test",displayName:"Test",role:"BILLING",lastLoginAt:null};
  expect(parseAdminIdentity({adminUser:user,session:{contextId:other+":BILLING"}}).contextId).toBe(other+":BILLING");
  expect(()=>parseAdminIdentity({adminUser:user,session:{contextId:other+":SUPPORT"}})).toThrow();
  expect(()=>parseAdminIdentity({adminUser:user})).toThrow();
  expect(adminRequestPath("/api/admin/billing/attention?after=1")).toBe("/api/admin/billing/attention?after=1");
  for(const path of ["https://example.test/api/admin/me","//example.test/api/admin/me","/api/admin/../../v1/me","/v1/me","/api/admin/me#fragment"])expect(()=>adminRequestPath(path)).toThrow();
 });
});
