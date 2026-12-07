/** Review-only pickup price calculation. Integer quantities only in this
 * first contract (e.g. bags). Tax, measured stock and COGS use the canonical
 * sale path later. No reservation, invoice or receipt is changed here.
 */
export type PickupPolicy="FIXED"|"FLOATING"|"SHARED_INCREASE";
export type PickupTerms={
 agreementId:string;currencyCode:string;policy:PickupPolicy;agreedUnitNetMinor:number;
 quantityCommitted:number;validUntil:string;customerIncreaseBps:number;consentReference:string;
};
export type PickupQuoteInput={
 terms:PickupTerms;quantityAlreadyPicked:number;quantity:number;currentUnitNetMinor:number;quotedAt:string;
};
function count(n:number,positive=false):bigint{
 if(!Number.isSafeInteger(n)||n<(positive?1:0))throw new Error("Invalid pickup quantity or amount.");return BigInt(n);
}
function safe(n:bigint):number{
 if(n>BigInt(Number.MAX_SAFE_INTEGER)||n< -BigInt(Number.MAX_SAFE_INTEGER))throw new Error("Pickup amount exceeds supported precision.");return Number(n);
}
function time(v:string){
 if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(Date.parse(v)).toISOString()!==v)throw new Error("Invalid agreement timestamp.");return Date.parse(v);
}
/** Shared policy: customer bears agreed fraction of positive increase;
 * decreases are passed through in full (proposed policy, not assumed consent).
 * Round the customer share once per unit; pickup splitting cannot alter the
 * result at the same current price. Expiry requires a new agreed revision.
 */
export function quoteReservationPickup(input:PickupQuoteInput){
 const {terms:t}=input;
 if(typeof t.agreementId!=="string"||!t.agreementId.trim()||typeof t.consentReference!=="string"||!t.consentReference.trim()||typeof t.currencyCode!=="string"||!(/^[A-Z]{3}$/).test(t.currencyCode)||!["FIXED","FLOATING","SHARED_INCREASE"].includes(t.policy))throw new Error("Explicit pickup agreement required.");
 if(time(input.quotedAt)>=time(t.validUntil))throw new Error("Pickup agreement expired; obtain a new agreed revision.");
 const committed=count(t.quantityCommitted,true),already=count(input.quantityAlreadyPicked),q=count(input.quantity,true);
 if(already+q>committed)throw new Error("Pickup exceeds remaining committed quantity.");
 const agreed=count(t.agreedUnitNetMinor),market=count(input.currentUnitNetMinor),bps=count(t.customerIncreaseBps);
 if(bps>10000n||(t.policy==="FIXED"&&bps!==0n)||(t.policy==="FLOATING"&&bps!==10000n))throw new Error("Invalid agreed price-sharing policy.");
 const difference=market-agreed;
 const customerUnit=t.policy==="FIXED"?agreed:t.policy==="FLOATING"?market:
 difference<=0n?market:agreed+(difference*bps+5000n)/10000n;
 return {agreementId:t.agreementId,currencyCode:t.currencyCode,policy:t.policy,quantity:input.quantity,remainingQuantity:safe(committed-already-q),
   originalNetMinor:safe(agreed*q),marketNetMinor:safe(market*q),customerNetMinor:safe(customerUnit*q),
   customerAdjustmentMinor:safe((customerUnit-agreed)*q),merchantMarketDifferenceMinor:safe((market-customerUnit)*q),
   quotedAt:input.quotedAt,requiresPostedSale:true as const};
}
