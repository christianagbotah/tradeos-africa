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
