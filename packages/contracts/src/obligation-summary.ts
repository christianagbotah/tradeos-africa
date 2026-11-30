/** Advisory calculation over the loaded account detail, never the complete ledger.
 * Device time is explicitly supplied by the presentation layer. No mutation. */
export function summarizeListedObligations(input:unknown,asOf:number){
 if(!Array.isArray(input)||!Number.isFinite(asOf))return null;
 const seen=new Set<string>();
 let openMinor=0,pastDueMinor=0,openCount=0,pastDueCount=0;
 for(const value of input){
  if(!value||typeof value!=="object")return null;
  const {id,originalMinor,openMinor:amount,dueAt}=value;
  if(typeof id!=="string"||!id||seen.has(id)||!Number.isSafeInteger(originalMinor)||originalMinor<0||!Number.isSafeInteger(amount)||amount<0||amount>originalMinor||typeof dueAt!=="string"||!Number.isFinite(Date.parse(dueAt)))return null;
  seen.add(id);
  if(amount===0)continue;
  openCount++;openMinor+=amount;
  if(Date.parse(dueAt)<asOf){pastDueCount++;pastDueMinor+=amount;}
  if(!Number.isSafeInteger(openMinor)||!Number.isSafeInteger(pastDueMinor))return null;
 }
 return {openMinor,pastDueMinor,openCount,pastDueCount};
}
