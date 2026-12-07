/** Pure, review-only commission calculation. Inputs must be sourced from
 * verified posted service lines and accepted returns by the future API.
 * The cashier is not assumed to be the service provider.
 */
export interface SalonCommissionLine {
  businessId:string;branchId:string;bookingId:string;staffId:string;saleLineId:string;
  currencyCode:string;grossServiceNetMinor:number;acceptedReturnNetMinor:number;
  rateBps:number;bookingState:"COMPLETED";itemKind:"SERVICE";
  saleState:"COMPLETED"|"PARTIALLY_REFUNDED"|"REFUNDED";
}
export interface SalonCommissionReview extends SalonCommissionLine {
  retainedServiceNetMinor:number;
  estimatedCommissionMinor:number;
  basis:"NET_SERVICE_REVENUE_AFTER_ACCEPTED_RETURNS";
  payable:false;
}
export interface SalonCommissionStaffTotal {
  staffId:string;currencyCode:string;serviceNetMinor:number;estimatedCommissionMinor:number;lineCount:number;
}
const validId=(v:unknown)=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
function safeAdd(a:number,b:number):number {
  const total=a+b;if(!Number.isSafeInteger(total))throw new Error("Commission total exceeds supported precision.");return total;
}
/** Round once on each line's cumulative retained net revenue. A split
 * return produces the same final estimate as a single equivalent return.
 * Taxes, tips, collection timing and payroll settlement are not included.
 */
export function estimateSalonCommission(line:SalonCommissionLine):SalonCommissionReview {
  const {currencyCode,grossServiceNetMinor:gross,acceptedReturnNetMinor:returned,rateBps}=line;
  if(![line.businessId,line.branchId,line.bookingId,line.staffId,line.saleLineId].every(validId)||
    !/^[A-Z]{3}$/.test(currencyCode)||!Number.isSafeInteger(gross)||gross<0||
    !Number.isSafeInteger(returned)||returned<0||returned>gross||
    !Number.isSafeInteger(rateBps)||rateBps<0||rateBps>10000||
    line.bookingState!=="COMPLETED"||line.itemKind!=="SERVICE"||
    !["COMPLETED","PARTIALLY_REFUNDED","REFUNDED"].includes(line.saleState))
    throw new Error("Invalid posted service commission evidence.");
  const retained=gross-returned;
  const commission=Number((BigInt(retained)*BigInt(rateBps)+5000n)/10000n);
  return {...line,retainedServiceNetMinor:retained,estimatedCommissionMinor:commission,
    basis:"NET_SERVICE_REVENUE_AFTER_ACCEPTED_RETURNS",payable:false};
}
/** Caller supplies one current attribution per service line, never a list
 * of historical corrections. Reject duplicates and mixed branches.
 * Totals are separated by currency and staff, not aggregated across money.
 */
export function reviewSalonCommissions(scope:{businessId:string;branchId:string},lines:readonly SalonCommissionLine[]){
  if(!validId(scope.businessId)||!validId(scope.branchId)||lines.length>10000)throw new Error("Invalid commission review scope.");
  const seen=new Set<string>(),totals=new Map<string,SalonCommissionStaffTotal>();
  const items=lines.map(line=>{
    const review=estimateSalonCommission(line),id=line.saleLineId.toLowerCase();
    if(line.businessId.toLowerCase()!==scope.businessId.toLowerCase()||line.branchId.toLowerCase()!==scope.branchId.toLowerCase()||seen.has(id))
      throw new Error("Duplicate or out-of-scope service line.");
    seen.add(id);
    const staffId=line.staffId.toLowerCase(),key=staffId+":"+line.currencyCode;
    const previous=totals.get(key)??{staffId,currencyCode:line.currencyCode,serviceNetMinor:0,estimatedCommissionMinor:0,lineCount:0};
    totals.set(key,{...previous,serviceNetMinor:safeAdd(previous.serviceNetMinor,review.retainedServiceNetMinor),
      estimatedCommissionMinor:safeAdd(previous.estimatedCommissionMinor,review.estimatedCommissionMinor),lineCount:previous.lineCount+1});
    return review;
  });
  return {items,totals:[...totals.values()].sort((a,b)=>a.staffId.localeCompare(b.staffId)||a.currencyCode.localeCompare(b.currencyCode)),payable:false as const};
}
