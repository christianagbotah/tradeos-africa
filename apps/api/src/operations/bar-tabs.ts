import type { FastifyInstance, FastifyReply } from "fastify";
import { requireBusinessRole, type BusinessAccess, type BusinessRole } from "../auth/authorization.js";
import { authenticateAccessToken, AuthError } from "../auth/security.js";
import { withTransaction, type DatabaseClient, type DatabasePool } from "../db.js";

const roles: readonly BusinessRole[] = ["OWNER", "ADMIN", "MANAGER"];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Scope = { businessId: string; branchId: string };
type Query = { businessId?: string; branchId?: string; from?: string; to?: string };
type Actor = BusinessAccess & { staffId: string };
class TabError extends Error {
  readonly code: string; readonly statusCode: number;
  constructor(code: string, statusCode: number, message: string) { super(message); this.code=code; this.statusCode=statusCode; }
}
function requiredId(value: unknown): string {
  if (typeof value !== "string" || !uuid.test(value)) throw new TabError("INVALID_SCOPE",400,"Valid identifiers are required.");
  return value.toLowerCase();
}
function scope(query: Query): Scope {
  return { businessId: requiredId(query.businessId), branchId: requiredId(query.branchId) };
}
function object(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) {
    throw new TabError("INVALID_TAB",400,"Unexpected tab fields.");
  }
  return value as Record<string,unknown>;
}
async function actor(pool: DatabasePool, authorization: string | undefined, s: Scope): Promise<Actor> {
  const auth = await authenticateAccessToken(pool,authorization);
  const access = await requireBusinessRole(pool,auth,s.businessId,roles);
  if (!access.staffId) throw new AuthError("An active staff actor is required.",403,"STAFF_ACTOR_REQUIRED");
  return { ...access,staffId:access.staffId };
}
async function verifyScope(client: DatabaseClient, s: Scope, a: Actor, write: boolean) {
  const branch = await client.query("SELECT id FROM branches WHERE business_id=$1 AND id=$2 AND is_active=true " + (write ? "FOR UPDATE" : "FOR SHARE"),[s.businessId,s.branchId]);
  if (!branch.rowCount) throw new TabError("BRANCH_NOT_FOUND",404,"Active branch not found.");
  const membership = await client.query(`SELECT m.id FROM business_memberships m JOIN staff st ON st.id=m.staff_id AND st.business_id=m.business_id
    JOIN businesses b ON b.id=m.business_id
    WHERE m.id=$1 AND m.business_id=$2 AND m.staff_id=$3 AND m.status='ACTIVE'
    AND m.role IN ('OWNER','ADMIN','MANAGER') AND st.is_active=true AND b.status='ACTIVE' AND b.business_type='DRINKING_SPOT' FOR SHARE OF m,st,b`,
    [a.membershipId,s.businessId,a.staffId]);
  if (!membership.rowCount) throw new AuthError("Business access is unavailable.",403,"BUSINESS_ACCESS_DENIED");
}
type Tab={id:string;business_id:string;branch_id:string;customer_id:string;label:string;currency_code:string;opened_by_staff_id:string;opened_at:Date;closed_by_staff_id:string|null;closed_at:Date|null;close_command_id:string|null;close_note:string|null};
type Linked={sale_id:string;obligation_id:string;command_id:string;actor_staff_id:string;linked_at:Date;original_minor:string;open_minor:string};
function money(v:unknown){const n=Number(v);if(!Number.isSafeInteger(n)||n<0)throw new TabError("INVALID_DEBT",409,"Tab debt could not be verified.");return n;}
function note(v:unknown,max:number){if(typeof v!=="string"||!v.trim()||v.trim().length>max||/[\u0000-\u001f\u007f]/.test(v))throw new TabError("INVALID_TAB",400,"Valid tab text required.");return v.trim();}
function fail(e:unknown,reply:FastifyReply){
 if(e instanceof TabError||e instanceof AuthError)return reply.code(e.statusCode).send({error:e.code,message:e.message});
 const pg=e as {code?:string}|null;if(pg?.code==="23505"||pg?.code==="23514")return reply.code(409).send({error:"TAB_CONFLICT",message:"Tab or credit evidence changed. Refresh and review."});throw e;
}
async function tab(c:DatabaseClient,s:Scope,id:string,lock=false){const r=(await c.query<Tab>("SELECT * FROM bar_tabs WHERE business_id=$1 AND branch_id=$2 AND id=$3"+(lock?" FOR UPDATE":""),[s.businessId,s.branchId,id])).rows[0];if(!r)throw new TabError("TAB_NOT_FOUND",404,"Tab unavailable in this branch.");return r;}
async function view(c:DatabaseClient,r:Tab){
 const linked=await c.query<Linked>(`SELECT l.*,o.original_minor,o.open_minor FROM bar_tab_sales l JOIN customer_credit_obligations o ON o.id=l.obligation_id AND o.sale_id=l.sale_id AND o.business_id=l.business_id AND o.branch_id=l.branch_id AND o.customer_id=$2 WHERE l.tab_id=$1 ORDER BY l.linked_at,l.sale_id LIMIT 501`,[r.id,r.customer_id]);
 if(linked.rows.length>500)throw new TabError("TAB_LIMIT",409,"Tab exceeds workspace limit.");
 const sales=linked.rows.map(x=>({saleId:x.sale_id,obligationId:x.obligation_id,commandId:x.command_id,actorStaffId:x.actor_staff_id,linkedAt:x.linked_at.toISOString(),originalMinor:money(x.original_minor),openMinor:money(x.open_minor)}));
 const originalMinor=money(sales.reduce((n,x)=>n+x.originalMinor,0)),openMinor=money(sales.reduce((n,x)=>n+x.openMinor,0));
 return {businessId:r.business_id,branchId:r.branch_id,tabId:r.id,customerId:r.customer_id,label:r.label,currencyCode:r.currency_code,openedBy:r.opened_by_staff_id,openedAt:r.opened_at.toISOString(),closedBy:r.closed_by_staff_id,closedAt:r.closed_at?.toISOString()??null,closeCommandId:r.close_command_id,closeNote:r.close_note,state:r.closed_at?"CLOSED":"OPEN",originalMinor,openMinor,sales};
}
async function audit(c:DatabaseClient,s:Scope,a:Actor,id:string,command:string,event:string,payload:object){await c.query(`INSERT INTO audit_events(business_id,branch_id,actor_staff_id,event_type,entity_type,entity_id,correlation_id,payload) VALUES($1,$2,$3,$4,'BAR_TAB',$5,$6,$7::jsonb)`,[s.businessId,s.branchId,a.staffId,event,id,command,JSON.stringify(payload)]);}
async function lockCommand(c:DatabaseClient,s:Scope,command:string){await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",["bar-tab-command:"+s.businessId+":"+command]);}
export function registerBarTabRoutes(app:FastifyInstance,pool:DatabasePool){
 const endpoint="/v1/bar/tabs";
 app.get<{Querystring:Query}>(endpoint,async(request,reply)=>{
  try{const s=scope(request.query),a=await actor(pool,request.headers.authorization,s);
   const result=await withTransaction(pool,async c=>{
    await verifyScope(c,s,a,false);
    const rows=await c.query<Tab>("SELECT * FROM bar_tabs WHERE business_id=$1 AND branch_id=$2 ORDER BY (closed_at IS NULL) DESC,opened_at DESC,id LIMIT 101",[s.businessId,s.branchId]);
    if(rows.rows.length>100&&!rows.rows[100]!.closed_at)throw new TabError("TAB_LIMIT",409,"Too many open tabs; contact support.");
    const tabs=[];for(const r of rows.rows.slice(0,100))tabs.push(await view(c,r));
    return {...s,tabs,hasMore:rows.rows.length>100};
   });return reply.header("Cache-Control","private, no-store").send(result);
  }catch(e){return fail(e,reply);}
 });
 app.post<{Querystring:Query;Body:unknown}>(endpoint,async(request,reply)=>{
  try{const s=scope(request.query),a=await actor(pool,request.headers.authorization,s),b=object(request.body,["tabId","customerId","label"]),id=requiredId(b.tabId),customerId=requiredId(b.customerId),label=note(b.label,80);
   const result=await withTransaction(pool,async c=>{
    await verifyScope(c,s,a,true);
    const prior=(await c.query<Tab>("SELECT * FROM bar_tabs WHERE id=$1 AND business_id=$2 AND branch_id=$3",[id,s.businessId,s.branchId])).rows[0];
    if(prior){if(prior.customer_id!==customerId||prior.label!==label||prior.opened_by_staff_id!==a.staffId)throw new TabError("COMMAND_CONFLICT",409,"Tab identity already used.");return {tab:await view(c,prior),replayed:true};}
    const customer=(await c.query<{currency_code:string}>("SELECT b.currency_code FROM customers c JOIN businesses b ON b.id=c.business_id WHERE c.id=$1 AND c.business_id=$2 AND c.is_active AND c.credit_limit_minor>0 FOR SHARE OF c,b",[customerId,s.businessId])).rows[0];
    if(!customer)throw new TabError("CUSTOMER_UNAVAILABLE",404,"Select an active customer with an approved credit limit.");
    if(Number((await c.query("SELECT count(*) FROM bar_tabs WHERE business_id=$1 AND branch_id=$2 AND closed_at IS NULL",[s.businessId,s.branchId])).rows[0]?.count)>=100)throw new TabError("TAB_LIMIT",409,"Close a settled tab first.");
    const r=(await c.query<Tab>("INSERT INTO bar_tabs(id,business_id,branch_id,customer_id,label,currency_code,opened_by_staff_id,opened_at) VALUES($1,$2,$3,$4,$5,$6,$7,now()) RETURNING *",[id,s.businessId,s.branchId,customerId,label,customer.currency_code,a.staffId])).rows[0]!;
    await audit(c,s,a,id,id,"BAR_TAB_OPENED",{customerId});return {tab:await view(c,r),replayed:false};
   });return reply.header("Cache-Control","private, no-store").code(result.replayed?200:201).send(result);
  }catch(e){return fail(e,reply);}
 });
 app.get<{Querystring:Query;Params:{tabId:string}}>(endpoint+"/:tabId/candidates",async(request,reply)=>{
  try{const s=scope(request.query),a=await actor(pool,request.headers.authorization,s),id=requiredId(request.params.tabId);
   const result=await withTransaction(pool,async c=>{await verifyScope(c,s,a,false);const t=await tab(c,s,id);
    const rows=t.closed_at?[]:(await c.query<{sale_id:string;original_minor:string;open_minor:string;completed_at:Date}>(`SELECT s.id AS sale_id,o.original_minor,o.open_minor,s.completed_at FROM sales s JOIN customer_credit_obligations o ON o.sale_id=s.id AND o.business_id=s.business_id AND o.branch_id=s.branch_id AND o.customer_id=s.customer_id
     WHERE s.business_id=$1 AND s.branch_id=$2 AND s.customer_id=$3 AND s.currency_code=$4 AND o.currency_code=$4 AND s.completed_at>=$5 AND s.status IN ('COMPLETED','PARTIALLY_REFUNDED') AND o.open_minor>0 AND NOT EXISTS(SELECT 1 FROM bar_tab_sales l WHERE l.sale_id=s.id) ORDER BY s.completed_at,s.id LIMIT 501`,[s.businessId,s.branchId,t.customer_id,t.currency_code,t.opened_at])).rows;
    if(rows.length>500)throw new TabError("TAB_LIMIT",409,"Too many unpaid sales to list.");
    return {...s,tabId:id,items:rows.map(x=>({saleId:x.sale_id,originalMinor:money(x.original_minor),openMinor:money(x.open_minor),completedAt:x.completed_at.toISOString()}))};
   });return reply.header("Cache-Control","private, no-store").send(result);
  }catch(e){return fail(e,reply);}
 });
 app.post<{Querystring:Query;Params:{tabId:string};Body:unknown}>(endpoint+"/:tabId/sales",async(request,reply)=>{
  try{const s=scope(request.query),a=await actor(pool,request.headers.authorization,s),id=requiredId(request.params.tabId),b=object(request.body,["saleId","commandId"]),saleId=requiredId(b.saleId),command=requiredId(b.commandId);
   const result=await withTransaction(pool,async c=>{await verifyScope(c,s,a,true);await lockCommand(c,s,command);const t=await tab(c,s,id,true);
    const prior=(await c.query<{tab_id:string;sale_id:string;actor_staff_id:string}>("SELECT tab_id,sale_id,actor_staff_id FROM bar_tab_sales WHERE business_id=$1 AND command_id=$2",[s.businessId,command])).rows[0];
    if(prior){if(prior.tab_id!==id||prior.sale_id!==saleId||prior.actor_staff_id!==a.staffId)throw new TabError("COMMAND_CONFLICT",409,"Tab sale command already used.");return {tab:await view(c,t),saleId,commandId:command,replayed:true};}
    if(t.closed_at)throw new TabError("TAB_CLOSED",409,"Tab already closed.");
    if(Number((await c.query("SELECT count(*) FROM bar_tab_sales WHERE tab_id=$1",[id])).rows[0]?.count)>=500)throw new TabError("TAB_LIMIT",409,"Tab sale limit reached.");
    const obligation=(await c.query<{id:string}>(`SELECT o.id FROM customer_credit_obligations o JOIN sales s ON s.id=o.sale_id AND s.business_id=o.business_id AND s.branch_id=o.branch_id AND s.customer_id=o.customer_id WHERE s.id=$1 AND s.business_id=$2 AND s.branch_id=$3 AND s.customer_id=$4 AND s.currency_code=$5 AND o.currency_code=$5 AND s.completed_at>=$6 AND s.status IN ('COMPLETED','PARTIALLY_REFUNDED') AND o.open_minor>0 FOR UPDATE OF s,o`,[saleId,s.businessId,s.branchId,t.customer_id,t.currency_code,t.opened_at])).rows[0];
    if(!obligation)throw new TabError("SALE_UNAVAILABLE",404,"Select an unpaid credit sale posted after this tab opened.");
    await c.query("INSERT INTO bar_tab_sales(tab_id,business_id,branch_id,sale_id,obligation_id,command_id,actor_staff_id,linked_at) VALUES($1,$2,$3,$4,$5,$6,$7,now())",[id,s.businessId,s.branchId,saleId,obligation.id,command,a.staffId]);
    await audit(c,s,a,id,command,"BAR_TAB_SALE_LINKED",{saleId});return {tab:await view(c,t),saleId,commandId:command,replayed:false};
   });return reply.header("Cache-Control","private, no-store").code(result.replayed?200:201).send(result);
  }catch(e){return fail(e,reply);}
 });
 app.post<{Querystring:Query;Params:{tabId:string};Body:unknown}>(endpoint+"/:tabId/close",async(request,reply)=>{
  try{const s=scope(request.query),a=await actor(pool,request.headers.authorization,s),id=requiredId(request.params.tabId),b=object(request.body,["commandId","note"]),command=requiredId(b.commandId),reason=note(b.note,250);
   const result=await withTransaction(pool,async c=>{await verifyScope(c,s,a,true);await lockCommand(c,s,command);const t=await tab(c,s,id,true);
    if(t.closed_at){if(t.close_command_id!==command||t.closed_by_staff_id!==a.staffId||t.close_note!==reason)throw new TabError("TAB_CLOSED",409,"Tab already closed.");return {tab:await view(c,t),replayed:true};}
    const unlinked=(await c.query("SELECT 1 FROM customer_credit_obligations o JOIN sales s ON s.id=o.sale_id AND s.business_id=o.business_id AND s.branch_id=o.branch_id AND s.customer_id=o.customer_id WHERE o.business_id=$1 AND o.branch_id=$2 AND o.customer_id=$3 AND o.currency_code=$4 AND o.open_minor>0 AND s.completed_at>=$5 AND s.status IN ('COMPLETED','PARTIALLY_REFUNDED') AND NOT EXISTS(SELECT 1 FROM bar_tab_sales l WHERE l.sale_id=s.id) LIMIT 1",[s.businessId,s.branchId,t.customer_id,t.currency_code,t.opened_at])).rowCount;
    if(unlinked)throw new TabError("TAB_UNPAID",409,"There are unlinked unpaid sales for this customer since the tab opened. Link or settle them before closing.");
    const v=await view(c,t);if(v.openMinor!==0)throw new TabError("TAB_UNPAID",409,"Settle the linked posted sales through customer payments or advance allocations first.");
    const closed=(await c.query<Tab>("UPDATE bar_tabs SET closed_at=now(),closed_by_staff_id=$2,close_command_id=$3,close_note=$4 WHERE id=$1 RETURNING *",[id,a.staffId,command,reason])).rows[0]!;
    await audit(c,s,a,id,command,"BAR_TAB_CLOSED",{linkedSales:v.sales.length});return {tab:await view(c,closed),replayed:false};
   });return reply.header("Cache-Control","private, no-store").send(result);
  }catch(e){return fail(e,reply);}
 });
}
