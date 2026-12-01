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
