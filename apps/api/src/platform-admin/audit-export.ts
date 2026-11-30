import type {DatabasePool} from "../db.js";
import {PlatformAdminError,type PlatformAdminContext} from "./security.js";
const LIMIT=5000;
const ROLES=new Set(["SUPER_ADMIN","PLATFORM_ADMIN"]);
export function auditCsvCell(value:unknown):string{
 const text=String(value??"").replace(/[\u0000-\u001f\u007f-\u009f]/g," ").trim();
 return '"'+(/^[=+@-]/.test(text)?"'"+text:text).replace(/"/g,'""')+'"';
}
function parseDate(raw:unknown):Date{
 if(typeof raw!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(raw))throw new PlatformAdminError("Select a valid UTC date range",400,"ADMIN_AUDIT_RANGE_INVALID");
 const d=new Date(raw+"T00:00:00.000Z");
 if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==raw)throw new PlatformAdminError("Select a valid UTC date range",400,"ADMIN_AUDIT_RANGE_INVALID");
 return d;
}
export async function exportAdminAuditMetadata(pool:DatabasePool,actor:PlatformAdminContext,query:{from?:unknown;to?:unknown}){
 if(!ROLES.has(actor.role))throw new PlatformAdminError("Platform audit export permission required",403,"ADMIN_AUDIT_EXPORT_FORBIDDEN");
 const start=parseDate(query.from),last=parseDate(query.to),end=new Date(last.getTime()+86400000);
 if(end<=start||end.getTime()-start.getTime()>31*86400000)throw new PlatformAdminError("Choose at most 31 calendar days",400,"ADMIN_AUDIT_RANGE_INVALID");
 const result=await pool.query<{id:string;occurred_at:Date;platform_user_id:string|null;business_id:string|null;event_type:string;entity_type:string}>(`
  SELECT id,occurred_at,platform_user_id,business_id,event_type,entity_type
  FROM platform_audit_events WHERE occurred_at >= $1 AND occurred_at < $2
  ORDER BY occurred_at,id LIMIT $3
 `,[start,end,LIMIT+1]);
 if(result.rows.length>LIMIT)throw new PlatformAdminError("More than 5,000 audit events match. Narrow the date range.",409,"ADMIN_AUDIT_EXPORT_LIMIT");
 const columns=["Event ID","Occurred at UTC","Platform actor ID","Business ID","Event type","Entity type"];
 return [columns.map(auditCsvCell).join(","),...result.rows.map(row=>[row.id,row.occurred_at.toISOString(),row.platform_user_id,row.business_id,row.event_type,row.entity_type].map(auditCsvCell).join(","))].join("\r\n")+"\r\n";
}
