/** Presentation only; preserve machine identifiers. */
export function workspaceLabel(value:string):string{
 if(value==="RETAIL_HARDWARE")return "Hardware retail";
 if(value==="POS_ATTENDANT")return "POS attendant";
 return value.trim().replace(/[_-]+/g," ").toLowerCase().replace(/\b[a-z]/g,c=>c.toUpperCase())||"Not specified";
}
export const canReviewReceipts=(role:string)=>["OWNER","ADMIN","MANAGER","ACCOUNTANT"].includes(role);
export function rejectedTransactionGuidance(role:string):string{
 return canReviewReceipts(role)
 ? "Review the original transaction below. Compare its reference with Sales and the server receipt. If you cannot reconcile it, contact TradeOS support. Do not enter a replacement transaction."
 : "Ask your business owner or authorized administrator to review the original transaction. Do not enter a replacement transaction.";
}
export function localRejectionMetadata(snapshot:{failed:ReadonlyArray<{mutation:{clientMutationId:string;businessId:string;branchId?:string;clientId:string;mutationType:string};result:{errorCode?:string|null};failedAt:string}>},scope:{businessId:string;branchId:string;deviceKey:string},ids:readonly string[]){
 const selected=new Set(ids);
 return snapshot.failed.filter(({mutation:m})=>m.businessId===scope.businessId&&m.branchId===scope.branchId&&m.clientId===scope.deviceKey&&selected.has(m.clientMutationId))
 .map(({mutation:m,result,failedAt})=>({clientMutationId:m.clientMutationId,mutationType:m.mutationType,failedAt,errorCode:typeof result.errorCode==="string"&&/^[A-Z0-9_]{1,100}$/.test(result.errorCode)?result.errorCode:null}));
}
