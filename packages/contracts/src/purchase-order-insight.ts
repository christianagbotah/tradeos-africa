/** Read-only line progress and posted receiving cost comparison.
 * Never sum quantities of different purchase units or infer supplier payables. */
export function purchaseOrderInsight(input:unknown){
 if(!input||typeof input!=="object")return null;
 const o=input as Record<string,unknown>;
 const {lines,receivedTotalMinor,priceVarianceMinor,receiptCount,fulfillmentStatus}=o;
 if(!Array.isArray(lines)||lines.length===0||!Number.isSafeInteger(receivedTotalMinor)||!Number.isSafeInteger(priceVarianceMinor)||!Number.isSafeInteger(receiptCount))return null;
 const actual=receivedTotalMinor as number,variance=priceVarianceMinor as number,count=receiptCount as number;
 if(actual<0||count<0||!Number.isSafeInteger(actual-variance)||actual-variance<0)return null;
 const ids=new Set<string>();let complete=0,started=0;
 for(const l of lines){
  if(!l||typeof l!=="object"||typeof l.id!=="string"||!l.id||ids.has(l.id))return null;
  const {quantity:q,receivedQuantity:a,remainingQuantity:b}=l;
  if(![q,a,b].every(v=>typeof v==="number"&&Number.isFinite(v))||q<=0||a<0||b<0||a>q||b>q||Math.abs(q-a-b)>Math.max(1e-8,Number.EPSILON*q*4))return null;
  ids.add(l.id);if(a>0)started++;if(b===0)complete++;
 }
 const expected=started===0?"NOT_RECEIVED":complete===lines.length?"RECEIVED":"PARTIAL";
 if(fulfillmentStatus!==expected||(started===0&&(actual!==0||variance!==0||count!==0))||(started>0&&count===0))return null;
 return {totalLines:lines.length,completeLines:complete,outstandingLines:lines.length-complete,actualMinor:actual,orderedEquivalentMinor:actual-variance,varianceMinor:variance,receiptCount:count};
}
