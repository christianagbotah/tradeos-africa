/** Summarize ONLY the listed return cases (the canonical endpoint caps at 25).
 * Recovery is posted historical evidence, not current payable or cash balance. */
export function summarizeListedPurchaseReturns(input:unknown){
 if(!Array.isArray(input)||input.length>25)return null;
 const seen=new Set<string>();
 let recoveryMinor=0,inventoryRemovedMinor=0,varianceMinor=0;
 for(const item of input){
  if(!item||typeof item!=="object")return null;
  const {id,supplierRecoveryMinor:r,inventoryValueRemovedMinor:v,purchasePriceVarianceMinor:d}=item;
  if(typeof id!=="string"||!id||seen.has(id)||![r,v,d].every(Number.isSafeInteger)||r<0||v<0||r-v!==d)return null;
  seen.add(id);
  recoveryMinor+=r;inventoryRemovedMinor+=v;varianceMinor+=d;
  if(![recoveryMinor,inventoryRemovedMinor,varianceMinor].every(Number.isSafeInteger))return null;
 }
 if(recoveryMinor-inventoryRemovedMinor!==varianceMinor)return null;
 return {count:seen.size,recoveryMinor,inventoryRemovedMinor,varianceMinor,possiblyTruncated:input.length===25};
}

/** Complete posted return totals, separate from the bounded history list. */
export interface PurchaseReturnTotals {
 purchaseId:string;businessId:string;branchId:string;currencyCode:string;
 count:number;recoveryMinor:number;inventoryRemovedMinor:number;varianceMinor:number;
 receiptMinor:number;receiptLessRecoveryMinor:number;
}
export function validPurchaseReturnTotals(input:unknown,scope:{id:string;businessId:string;branchId:string;currencyCode:string;totalMinor:number}):input is PurchaseReturnTotals{
 if(!input||typeof input!=="object")return false;
 const t=input as PurchaseReturnTotals;
 return t.purchaseId===scope.id&&t.businessId===scope.businessId&&t.branchId===scope.branchId&&t.currencyCode===scope.currencyCode&&t.receiptMinor===scope.totalMinor&&
  [t.count,t.recoveryMinor,t.inventoryRemovedMinor,t.varianceMinor,t.receiptMinor,t.receiptLessRecoveryMinor].every(Number.isSafeInteger)&&
  t.count>=0&&t.recoveryMinor>=0&&t.inventoryRemovedMinor>=0&&t.receiptMinor>=0&&
  t.recoveryMinor-t.inventoryRemovedMinor===t.varianceMinor&&t.receiptMinor-t.recoveryMinor===t.receiptLessRecoveryMinor&&
  (t.count!==0||(t.recoveryMinor===0&&t.inventoryRemovedMinor===0));
}
