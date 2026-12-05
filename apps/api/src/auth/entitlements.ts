import {AuthError} from "./security.js";
import {withTransaction,type DatabasePool,type DatabaseClient} from "../db.js";
import type {BusinessEntitlementOverview,EntitlementSource} from "@tradeos/contracts";
type Queryable=DatabasePool|DatabaseClient;
type EntitlementCode="AI_INSIGHTS"|"MAX_BRANCHES";
type Evidence={source:"OVERRIDE"|"PLAN"|"UNCONFIGURED";value:unknown};
export function validKnownEntitlement(code:string,value:unknown):boolean{
 if(code==="AI_INSIGHTS")return typeof value==="boolean";
 if(code==="MAX_BRANCHES")return typeof value==="number"&&Number.isSafeInteger(value)&&value>=1;
 return true; // Existing extension codes remain metadata until implemented.
}
/** An unexpired tenant override wins over the single current subscription's
 * plan. Missing policy is deliberately not an automatic commercial lockout.
 * A configured malformed value fails closed for this optional operation. */
export async function resolveEntitlement(queryable:Queryable,businessId:string,code:EntitlementCode):Promise<Evidence>{
 const result=await queryable.query<{source:Evidence["source"];value:unknown}>(`
  WITH candidates AS (
   SELECT 0 AS priority,'OVERRIDE' AS source,o.entitlement_value AS value
   FROM business_entitlement_overrides o
   WHERE o.business_id=$1 AND o.entitlement_code=$2 AND (o.expires_at IS NULL OR o.expires_at>now())
   UNION ALL
   SELECT 1 AS priority,'PLAN' AS source,e.entitlement_value AS value
   FROM business_subscriptions s JOIN plan_entitlements e ON e.plan_id=s.plan_id AND e.entitlement_code=$2
   WHERE s.business_id=$1 AND s.status IN ('TRIALING','ACTIVE','PAST_DUE','PAUSED')
  )
  SELECT source,value FROM candidates ORDER BY priority LIMIT 1
 `,[businessId,code]);
 const evidence=result.rows[0]??{source:"UNCONFIGURED",value:null};
 if(evidence.source!=="UNCONFIGURED"&&!validKnownEntitlement(code,evidence.value))
  throw new AuthError("Configured plan entitlement needs review. Contact platform support.",409,"ENTITLEMENT_INTEGRITY_REVIEW");
 return evidence;
}
export async function requireAiInsights(pool:DatabasePool,businessId:string){
 const policy=await resolveEntitlement(pool,businessId,"AI_INSIGHTS");
 if(policy.source!=="UNCONFIGURED"&&policy.value!==true)
  throw new AuthError("New AI insights are not included in this business plan. Contact your administrator.",403,"AI_INSIGHTS_NOT_ENTITLED");
}
/** Caller holds the business row lock; current subscription changes use that
 * same lock. Share-lock the plan to serialize against entitlement replacement. */
export async function requireActiveBranchCapacity(client:DatabaseClient,businessId:string){
 await client.query(`SELECT p.id FROM business_subscriptions s JOIN subscription_plans p ON p.id=s.plan_id
   WHERE s.business_id=$1 AND s.status IN ('TRIALING','ACTIVE','PAST_DUE','PAUSED') FOR SHARE OF p`,[businessId]);
 const policy=await resolveEntitlement(client,businessId,"MAX_BRANCHES");
 if(policy.source==="UNCONFIGURED")return;
 const count=(await client.query<{count:string}>("SELECT count(*)::text AS count FROM branches WHERE business_id=$1 AND is_active=true",[businessId])).rows[0]?.count;
 const active=Number(count);
 if(!Number.isSafeInteger(active)||active<0)throw new AuthError("Branch capacity could not be verified",409,"ENTITLEMENT_INTEGRITY_REVIEW");
 if(active>=Number(policy.value))throw new AuthError("Active branch limit reached. Deactivate an unused branch or request a plan change.",409,"BRANCH_PLAN_LIMIT_REACHED");
}

export async function getBusinessEntitlementOverview(pool:DatabasePool,businessId:string,userId:string):Promise<BusinessEntitlementOverview>{
 return withTransaction(pool,async client=>{
  await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
  const actor=(await client.query<{checked_at:Date}>(`
   SELECT now() AS checked_at FROM businesses b JOIN business_memberships m ON m.business_id=b.id
   WHERE b.id=$1 AND b.status='ACTIVE' AND m.user_id=$2 AND m.status='ACTIVE' AND m.role IN ('OWNER','ADMIN')
  `,[businessId,userId])).rows[0];
  if(!actor)throw new AuthError("Business access is unavailable",403,"BUSINESS_ACCESS_DENIED");
  const resolve=async(code:EntitlementCode):Promise<{source:EntitlementSource;value:unknown}>=>{
   try{return await resolveEntitlement(client,businessId,code);}
   catch(e){if(e instanceof AuthError&&e.code==="ENTITLEMENT_INTEGRITY_REVIEW")return {source:"INTEGRITY_REVIEW",value:null};throw e;}
  };
  const branch=await resolve("MAX_BRANCHES"),ai=await resolve("AI_INSIGHTS");
  const activeCount=Number((await client.query<{count:string}>("SELECT count(*)::text AS count FROM branches WHERE business_id=$1 AND is_active=true",[businessId])).rows[0]!.count);
  if(!Number.isSafeInteger(activeCount)||activeCount<0)throw Error("Invalid active branch count");
  const limit=branch.source==="PLAN"||branch.source==="OVERRIDE"?Number(branch.value):null;
  return {businessId,checkedAt:actor.checked_at.toISOString(),
   branches:{source:branch.source,activeCount,limit,canAdd:branch.source==="INTEGRITY_REVIEW"?null:limit===null||activeCount<limit},
   aiInsights:{source:ai.source,allowed:ai.source==="INTEGRITY_REVIEW"?null:ai.source==="UNCONFIGURED"||ai.value===true}};
 });
}
