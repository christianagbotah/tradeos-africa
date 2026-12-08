/** Metadata-only historical receipt review, not a posting or reversal API. */
export interface SyncReviewReceipt {
 id:string;
 mutationType:string;
 receivedAt:string;
 disposition:"REVIEW_REQUIRED";
}
export interface SyncReviewResponse {
 businessId:string;
 branchId:string;
 generatedAt:string;
 pendingCount:number;
 oldestReceivedAt:string|null;
 items:SyncReviewReceipt[];
 truncated:boolean;
 canReplay:false;
}

/** Receipt metadata is not proof that the local payload matched the original
 * posting. Absence is scoped to this authenticated device and branch only. */
export interface DeviceReceiptEvidenceItem{
 clientMutationId:string;
 receiptStatus:"RECEIVED"|"APPLIED"|"REJECTED"|"NOT_FOUND_ON_DEVICE"|"REVIEW_REQUIRED";
 mutationType:string|null;
 receivedAt:string|null;
}
export interface DeviceReceiptEvidenceResponse{
 businessId:string;
 branchId:string;
 generatedAt:string;
 items:DeviceReceiptEvidenceItem[];
 canReplay:false;
 canDiscard:false;
}

export function parseDeviceReceiptEvidence(raw:unknown,businessId:string,branchId:string,ids:readonly string[]):DeviceReceiptEvidenceResponse{
 const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
 const date=(v:unknown)=>typeof v==="string"&&Number.isFinite(Date.parse(v));
 if(!record(raw)||raw.businessId!==businessId||raw.branchId!==branchId||!date(raw.generatedAt)||raw.canReplay!==false||raw.canDiscard!==false||!Array.isArray(raw.items)||raw.items.length!==ids.length)throw Error("Receipt evidence could not be verified.");
 if(raw.items.some((v,i)=>!record(v)||v.clientMutationId!==ids[i]||!(v.receiptStatus==="NOT_FOUND_ON_DEVICE"?v.mutationType===null&&v.receivedAt===null:["RECEIVED","APPLIED","REJECTED","REVIEW_REQUIRED"].includes(String(v.receiptStatus))&&typeof v.mutationType==="string"&&/^[A-Z0-9_]{1,80}$/.test(v.mutationType)&&date(v.receivedAt))))throw Error("Receipt evidence references did not match.");
 // Return only the declared metadata, ignoring any unrecognized fields.
 return {businessId,branchId,generatedAt:raw.generatedAt as string,canReplay:false,canDiscard:false,items:raw.items.map(v=>{
  const x=v as DeviceReceiptEvidenceItem;return {clientMutationId:x.clientMutationId,receiptStatus:x.receiptStatus,mutationType:x.mutationType,receivedAt:x.receivedAt};
 })};
}
