import {withTransaction,type DatabasePool} from "../db.js";
import {AuthError} from "../auth/security.js";
import {selectedGateway} from "./service.js";
import {getHostedLiveAdmission,hostedLiveProvider} from "./live-readiness.js";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Scope={businessId:string;branchId:string;userId:string;role:string;membershipId:string};
const ROLES=["OWNER","ADMIN","MANAGER","ACCOUNTANT"];
type AttemptRow={
 id:string;sale_id:string;provider_code:string;state:string;currency_code:string;
 expected_amount_minor:string;payment_method:string;created_at:Date;updated_at:Date;
 sale_status:string|null;payment_status:string|null;ledger_matches:boolean;receipt_count:number;payment_count:number;
 canonical_matches:boolean;
};
const STATES=["PREPARED","INITIATING","READY","OUTCOME_UNKNOWN","REVIEW_REQUIRED","RECONCILED"];
/** Project evidence, not a declaration that money has cleared at a bank. */
export function projectHostedEvidence(r:AttemptRow){
 const reconciled=r.state==="RECONCILED"&&r.sale_status==="COMPLETED"&&r.payment_status==="SUCCEEDED"&&r.ledger_matches===true&&r.receipt_count===1&&r.payment_count===1&&r.canonical_matches===true;
 const unpaid=["PREPARED","INITIATING","READY","OUTCOME_UNKNOWN","REVIEW_REQUIRED"].includes(r.state)&&r.sale_status==="OPEN"&&r.payment_status==="PENDING"&&r.canonical_matches===true&&r.payment_count===1&&r.receipt_count===0&&r.ledger_matches===false;
 const valid=UUID.test(r.id)&&UUID.test(r.sale_id)&&hostedLiveProvider(r.provider_code)&&STATES.includes(r.state)&&r.currency_code==="GHS"&&["MOMO","CARD"].includes(r.payment_method)&&/^[1-9][0-9]*$/.test(r.expected_amount_minor)&&Number.isSafeInteger(Number(r.expected_amount_minor))&&Number.isSafeInteger(r.receipt_count)&&r.receipt_count>=0&&Number.isSafeInteger(r.payment_count)&&r.payment_count>=0;
 if(!valid)throw new AuthError("Hosted payment evidence is inconsistent.",409,"HOSTED_EVIDENCE_INVALID");
 return {attemptId:r.id,saleId:r.sale_id,provider:r.provider_code,state:r.state,currencyCode:r.currency_code,expectedAmountMinor:r.expected_amount_minor,paymentMethod:r.payment_method,recordedPayment:reconciled?"VERIFIED_RECEIPT" as const:unpaid?"UNPAID_OR_UNCONFIRMED" as const:"REVIEW_REQUIRED" as const,bankSettlementVerified:false,createdAt:r.created_at.toISOString(),updatedAt:r.updated_at.toISOString()};
}
/** A repeatable-read diagnostic, no provider I/O, mutation or credential projection.
 * Collection stays unavailable until independently reviewed routes are released. */
export async function getHostedPaymentEvidence(pool:DatabasePool,scope:Scope,limit:number){
 if(![scope.businessId,scope.branchId,scope.userId,scope.membershipId].every(v=>UUID.test(v))||!ROLES.includes(scope.role)||!Number.isSafeInteger(limit)||limit<1||limit>100)throw new AuthError("Invalid hosted evidence scope.",400,"HOSTED_EVIDENCE_SCOPE_INVALID");
 return withTransaction(pool,async tx=>{
  await tx.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
  const current=await tx.query("SELECT 1 FROM business_memberships m JOIN businesses b ON b.id=m.business_id JOIN branches br ON br.business_id=b.id WHERE m.id=$1 AND m.user_id=$2 AND b.id=$3 AND br.id=$4 AND m.role=$5 AND m.status='ACTIVE' AND b.status='ACTIVE' AND br.is_active",[scope.membershipId,scope.userId,scope.businessId,scope.branchId,scope.role]);
  if(current.rowCount!==1)throw new AuthError("Business or branch access changed.",403,"HOSTED_EVIDENCE_SCOPE_DENIED");
  const preferredProvider=await selectedGateway(tx,scope.businessId);
  const admittedMethods:string[]=[];
  if(hostedLiveProvider(preferredProvider)){
   for(const method of ["MOMO","CARD"] as const)if(await getHostedLiveAdmission(tx,scope.businessId,scope.branchId,preferredProvider,method))admittedMethods.push(method);
  }
  const result=await tx.query<AttemptRow>("SELECT a.id,a.sale_id,a.provider_code,a.state,a.currency_code,a.expected_amount_minor::text,a.payment_method,a.created_at,a.updated_at,s.status AS sale_status,p.status AS payment_status,"+
   "COALESCE(s.total_minor=a.expected_amount_minor AND p.amount_minor=a.expected_amount_minor AND s.currency_code=a.currency_code AND p.currency_code=a.currency_code AND p.method=a.payment_method AND (CASE WHEN a.state='RECONCILED' THEN p.provider_reference=a.provider_transaction_id ELSE p.provider_reference IS NULL END),false) AS canonical_matches,"+
    "(SELECT count(*)::int FROM cashbook_entries e WHERE e.business_id=a.business_id AND e.source_type='PAYMENT' AND e.source_id=a.payment_id AND e.entry_type='SALE_RECEIPT') AS receipt_count,"+
   "(SELECT count(*)::int FROM payments other WHERE other.business_id=a.business_id AND other.sale_id=a.sale_id) AS payment_count,"+
   "EXISTS(SELECT 1 FROM cashbook_entries e WHERE e.business_id=a.business_id AND e.branch_id=a.branch_id AND e.source_type='PAYMENT' AND e.source_id=a.payment_id AND e.money_account_id=a.clearing_account_id AND e.entry_type='SALE_RECEIPT' AND e.currency_code=a.currency_code AND e.method=a.payment_method AND e.amount_delta_minor=a.expected_amount_minor) AS ledger_matches "+
   "FROM hosted_gateway_live_attempts a LEFT JOIN sales s ON s.id=a.sale_id AND s.business_id=a.business_id AND s.branch_id=a.branch_id LEFT JOIN payments p ON p.id=a.payment_id AND p.sale_id=s.id AND p.business_id=a.business_id AND p.branch_id=a.branch_id "+
   "WHERE a.business_id=$1 AND a.branch_id=$2 ORDER BY a.updated_at DESC,a.id DESC LIMIT $3",[scope.businessId,scope.branchId,limit+1]);
  return {businessId:scope.businessId,branchId:scope.branchId,preferredProvider,admittedMethods,collectionEnabled:false,releaseStatus:"ROUTES_NOT_RELEASED" as const,attempts:result.rows.slice(0,limit).map(projectHostedEvidence),hasMore:result.rows.length>limit};
 });
}
