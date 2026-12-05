export const ADMIN_CONTEXT_HEADER="x-tradeos-admin-context";
const ROLES=new Set(["SUPER_ADMIN","PLATFORM_ADMIN","DEVELOPER","SUPPORT","BILLING","OPERATIONS"]);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type AdminIdentity={id:string;email:string;displayName:string;role:string;lastLoginAt:string|null};
export function parseAdminIdentity(value:unknown):{user:AdminIdentity;contextId:string}{
 if(!value||typeof value!=="object")throw Error("Administrator session could not be verified");
 const {adminUser:user,session}=value as {adminUser?:AdminIdentity;session?:{contextId?:unknown}};
 const contextId=session?.contextId;
 if(!user||!UUID.test(user.id)||typeof user.email!=="string"||typeof user.displayName!=="string"||!ROLES.has(user.role)||
    typeof contextId!=="string"||!UUID.test(contextId.split(":")[0]??"")||contextId.split(":").length!==2||contextId.split(":")[1]!==user.role)
  throw Error("Administrator session could not be verified");
 return {user,contextId};
}
export function adminRequestPath(path:string):string{
 const origin="https://admin.invalid";
 const url=new URL(path,origin);
 if(!path.startsWith("/api/admin/")||url.origin!==origin||!url.pathname.startsWith("/api/admin/")||url.hash)
  throw Error("Invalid administrator request path");
 return url.pathname+url.search;
}
/** In-memory, noncredential identity fence. A relogin, sign-out or scope
 * replacement invalidates every request started before that transition. */
export class AdminSessionFence{
 private revision=0;
 private identity:string|null=null;
 get current(){return this.identity;}
 snapshot(){return {revision:this.revision,identity:this.identity};}
 accepts(snapshot:ReturnType<AdminSessionFence["snapshot"]>){return snapshot.revision===this.revision&&snapshot.identity===this.identity;}
 invalidate(){this.revision++;this.identity=null;}
 establish(identity:string){if(identity!==this.identity){this.revision++;this.identity=identity;}}
}
