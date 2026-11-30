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
