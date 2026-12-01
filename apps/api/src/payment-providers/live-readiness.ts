import type {DatabaseClient,DatabasePool} from "../db.js";
import {AuthError} from "../auth/security.js";
import {selectedGateway} from "./service.js";
import {isGatewayVaultConfigured} from "./vault.js";
import type {GatewayTender} from "./hosted-adapters.js";
type Db=Pick<DatabaseClient,"query">|Pick<DatabasePool,"query">;
export type HostedLiveProvider="PAYSTACK"|"FLUTTERWAVE";
export type HostedLiveAdmission={id:string;provider:HostedLiveProvider;credentialRevision:number;clearingAccountId:string;method:GatewayTender};
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function hostedLiveProvider(value:unknown):value is HostedLiveProvider{return value==="PAYSTACK"||value==="FLUTTERWAVE";}
export function hostedLiveReleaseEnabled(provider:unknown):boolean{
 if(!hostedLiveProvider(provider))return false;
 return (provider==="PAYSTACK"?process.env.TRADEOS_PAYSTACK_POS_ENABLED:process.env.TRADEOS_FLUTTERWAVE_POS_ENABLED)==="true";
}
/** Read-only admission check, exact tenant/branch/tender/credential revision.
 * An API access probe or activation request by itself is not authority to collect. */
export async function getHostedLiveAdmission(db:Db,businessId:string,branchId:string,provider:HostedLiveProvider,method:GatewayTender):Promise<HostedLiveAdmission|null>{
 if(typeof businessId!=="string"||typeof branchId!=="string"||!UUID.test(businessId)||!UUID.test(branchId)||!hostedLiveProvider(provider)||!["MOMO","CARD"].includes(method)||!hostedLiveReleaseEnabled(provider)||!isGatewayVaultConfigured())return null;
 if(await selectedGateway(db,businessId)!==provider)return null;
 const result=await db.query<{id:string;credential_revision:number;clearing_account_id:string}>(
  "SELECT a.id,a.credential_revision,a.clearing_account_id FROM hosted_gateway_live_admissions a "+
  "JOIN businesses b ON b.id=a.business_id JOIN branches br ON br.id=a.branch_id AND br.business_id=b.id "+
  "JOIN business_merchant_gateway_credentials c ON c.business_id=a.business_id AND c.provider_code=a.provider_code AND c.environment='LIVE' "+
  "JOIN money_accounts m ON m.business_id=a.business_id AND m.id=a.clearing_account_id "+
  "JOIN platform_users reviewer ON reviewer.id=a.reviewed_by_platform_user_id JOIN platform_users approver ON approver.id=a.approved_by_platform_user_id "+
  "WHERE a.business_id=$1 AND a.branch_id=$2 AND a.provider_code=$3 AND a.payment_method=$4 "+
  "AND reviewer.id<>approver.id AND reviewer.is_active AND approver.is_active AND reviewer.role IN ('SUPER_ADMIN','PLATFORM_ADMIN') AND approver.role IN ('SUPER_ADMIN','PLATFORM_ADMIN') AND b.status='ACTIVE' AND b.country_code='GH' AND b.currency_code='GHS' AND br.is_active "+
  "AND c.status='VERIFIED' AND c.verified_at IS NOT NULL AND c.activation_requested_at IS NOT NULL AND c.revision=a.credential_revision "+
  "AND m.active AND m.method=a.payment_method AND m.kind='OTHER' AND m.provider=a.provider_code AND m.currency_code='GHS' AND (m.branch_id IS NULL OR m.branch_id=a.branch_id) "+
  "AND NOT EXISTS(SELECT 1 FROM hosted_gateway_live_revocations r WHERE r.admission_id=a.id)",
  [businessId,branchId,provider,method]);
 const row=result.rows[0];
 if(result.rows.length!==1||!row||typeof row.id!=="string"||typeof row.clearing_account_id!=="string"||!UUID.test(row.id)||!UUID.test(row.clearing_account_id)||!Number.isSafeInteger(row.credential_revision)||row.credential_revision<=0)return null;
 return {id:row.id,provider,credentialRevision:row.credential_revision,clearingAccountId:row.clearing_account_id,method};
}
export async function requireHostedLiveAdmission(db:Db,businessId:string,branchId:string,provider:HostedLiveProvider,method:GatewayTender){
 const admission=await getHostedLiveAdmission(db,businessId,branchId,provider,method);
 if(!admission)throw new AuthError("The selected provider is not approved for live collection in this branch and payment method.",409,"HOSTED_LIVE_NOT_ADMITTED");
 return admission;
}
