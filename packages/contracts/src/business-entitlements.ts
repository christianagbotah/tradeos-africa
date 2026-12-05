export type EntitlementSource="OVERRIDE"|"PLAN"|"UNCONFIGURED"|"INTEGRITY_REVIEW";
export type BusinessEntitlementOverview={
 businessId:string;checkedAt:string;
 branches:{source:EntitlementSource;activeCount:number;limit:number|null;canAdd:boolean|null};
 aiInsights:{source:EntitlementSource;allowed:boolean|null};
};
/** Evidence is scoped, bounded and explicitly separates unconfigured policy
 * from an invalid policy or an actual configured limit. */
export function validBusinessEntitlementOverview(raw:unknown,businessId:string):raw is BusinessEntitlementOverview{
 if(!raw||typeof raw!=="object")return false;
 const d=raw as BusinessEntitlementOverview,b=d.branches,a=d.aiInsights;
 if(d.businessId!==businessId||typeof d.checkedAt!=="string"||!Number.isFinite(Date.parse(d.checkedAt))||!b||!a||
  !Number.isSafeInteger(b.activeCount)||b.activeCount<0)return false;
 const configured=(s:unknown)=>s==="PLAN"||s==="OVERRIDE";
 const branchValid=configured(b.source)?typeof b.limit==="number"&&Number.isSafeInteger(b.limit)&&b.limit>=1&&b.canAdd===(b.activeCount<b.limit):
  b.source==="UNCONFIGURED"?b.limit===null&&b.canAdd===true:b.source==="INTEGRITY_REVIEW"&&b.limit===null&&b.canAdd===null;
 const aiValid=configured(a.source)?typeof a.allowed==="boolean":a.source==="UNCONFIGURED"?a.allowed===true:a.source==="INTEGRITY_REVIEW"&&a.allowed===null;
 return branchValid&&aiValid;
}
export function branchEntitlementLabel(b:BusinessEntitlementOverview["branches"]):string{
 if(b.source==="INTEGRITY_REVIEW")return "Branch policy requires platform review.";
 if(b.limit===null)return b.activeCount+" active branches · no configured plan limit.";
 return b.activeCount+" of "+b.limit+" active branches · "+(b.canAdd?"capacity available":"limit reached");
}
export function aiEntitlementLabel(a:BusinessEntitlementOverview["aiInsights"]):string{
 return a.allowed===null?"AI policy requires platform review.":a.source==="UNCONFIGURED"?"No configured AI restriction.":a.allowed?"New AI insights included.":"New AI insights restricted by plan.";
}
