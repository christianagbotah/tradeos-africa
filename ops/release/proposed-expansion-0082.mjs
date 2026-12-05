/** Review-only exact 0082 inventory. No root installation or activation.
 * The prior 0064 admission remains unchanged. Never use this module as an
 * authorization to deploy, modify data, or skip an independent review.
 */
import {assessMigrationLedger} from './check-promotion-migrations.mjs';
import {PROPOSED_0070_EXPANSION} from './proposed-expansion-0070.mjs';

export const REVIEW_SOURCE='210c33d8f5f90f4bcff4a96e67fc7c9f579c8473';
export const REVIEWED_0060_BASELINE=Object.freeze({
  "0001_core.sql": "12f0267076e6fc50732e7adbe0551e90ac53e5e8863f07057276eef08ffee469",
  "0002_platform_control_plane.sql": "2233527aa9272e8be12e697c2122c854e4a4b5f0899dbf051d9297d2154937cd",
  "0003_identity_and_memberships.sql": "4e4a17eeb59cc44d62c617ac42dce1764c8ae3eefc38eaa3f4ebf0f34abef011",
  "0004_refund_without_return.sql": "9a813b022dbb6e83a930dc449a3c6ebd082eb6282c6a0fa19994bac1652c6d49",
  "0005_customer_credit_ledger.sql": "7923efb00c3f5b9f333a6ce7984beee884e74b3a05608dd823e79bf1ac4fad64",
  "0006_suppliers_purchase_receiving.sql": "21fee0ada82e4f1b8813824a3df27b1e94fd4a87fa94c016536b601d79cf79c4",
  "0007_purchase_returns.sql": "4d62f8546151dc79e4c4773f6ea925e659fe0189cd2fbc079065dbeca3b58dcb",
  "0008_cashbook_expenses.sql": "eba712b3d6ae00b0d6c7a2c7254b506362019366555a259a5f1d7bce38092a5d",
  "0009_operating_days_shifts.sql": "06fc0e9f3c0ed26d54b89741b0266407a9cd5678a808956bd82e6af73ccf0878",
  "0010_money_accounts_reconciliation.sql": "dd75f95bf8ddbd76113812ed05ec5c531bbf702feecd456cb997bbc15b4481fd",
  "0011_financial_reporting_indexes.sql": "81ac6e22b008c6cf6382a65c4b87121a4e4e0dec8241f295dc091855904d933e",
  "0012_credit_terms_obligations.sql": "35c9e4540e8b5ef10996c3620c603e4c4f2fc6a80d2bb0a54282590d7a0d077e",
  "0013_demo_accounts.sql": "7c56eae7d26925ff9204ae25c4193dcdeeb2c7d1123e1a9c27141da6b9895eb5",
  "0014_master_data_revisions.sql": "a9d9c5f66402042cb11b61c1b3f536eec2235da8fcbab0fe1738cb610acbea65",
  "0015_exchange_cases.sql": "9921516ae03a33535403683b657dc889ccb6feedfd927fedc056f29e047519da",
  "0016_supplier_payment_provider_reference.sql": "f14db86ba4d8d6d3fb880dacaebd8b530b5e6d02c129c1b2f27b306c743efc84",
  "0017_staff_management.sql": "d21dd666d39f1d813c4018cf0e906ed65edbc7c8183b82290fb4ae1a60740bd0",
  "0018_account_business_control.sql": "3853c8e9f39129c93c67f9ab785e28186ce32840f4eb45898088e209c1c01e7f",
  "0019_managed_media.sql": "fa07e3508b558385acf8435f638dea9666e2ae13948eefa13ccc9872c6ce964f",
  "0020_platform_admin_auth.sql": "4dd76551eabd74c7ab71eb946831c5f9820fa6f634d4be006b8ae95dfc77e9d0",
  "0021_platform_billing.sql": "7b5acb09ee79d3fac318dde95aa71fae388b66d40a004b23d5f090a7f41dd70f",
  "0022_platform_ai_automation.sql": "b68ef0c2ce8c13329c6fba5504daa19764c27451d654e5a3a3b3f2fa438d67a8",
  "0023_business_ai_automation.sql": "2685c51d2732b069952060ef43e16bf268f2e5f4e59b980f5c320dd4daae4f00",
  "0024_business_action_events.sql": "3a09e3bb9de301e2276d49ca336272a78671d73144fa2c0607919fde76ffca15",
  "0025_business_attention_scheduler.sql": "a4e3a733a7fcf9708b40ac1084c3cb3cb368343a2493027db12a973a4d522125",
  "0026_business_automation_audit.sql": "9ecab59e1ea066b018c158409876198a02ca84c8cc994668a2c90e77a5b589b2",
  "0027_business_notification_reads.sql": "43a2eefa3635cb770709fbe338216210cb421ef14ccb501c95f0788041616c9e",
  "0028_subscription_checkout_attempts.sql": "9ca29fc41dd24f14d6c76279c668f542790eae98626af8b7ba13c3631ad05897",
  "0029_password_recovery.sql": "d9bc1b855e787b9f360eb1875e5899ec5730b7526b9d4ea28b30f748ec8ffdca",
  "0030_business_hubtel_sales.sql": "6984944cd68fc174accad8dcc7a35cffd1a9317c36111331ea0913919cdb5b90",
  "0031_commercial_documents.sql": "e518083c3cade41b675c2c8db008c8d78abac9f1df5e11035fbc79e668196d81",
  "0032_hubtel_pos_reconciliation.sql": "18ac1c503b023a0a9022a5287a9f7e33facdd2f35063e3c9da17872229487fac",
  "0033_supplier_purchase_orders.sql": "6d489d4d4818bd01369b0945cc297f982d590ea929f3a560d7d12718e1ff349f",
  "0034_purchase_order_receiving.sql": "cf0c83ba1edade9f9d480d66eab8fbc6be85683cea1264aa04bf7055b7c308e8",
  "0035_supplier_invoice_matching.sql": "0a343b0fb97f19ac6ec53445ed3c4b56483d54224c8338c4d7b66f2765203d4b",
  "0036_supplier_invoice_line_matching.sql": "58192f30b6e28141fc36bf62909efff18e72a11d8e6359fbba56092404d9cdc4",
  "0037_supplier_invoice_evidence.sql": "02c39230f6175d7d2da645e5efed7d10fc6cf04d6b1d7acb6a8be66ccde3cfdb",
  "0038_supplier_document_delivery_outbox.sql": "47c1d38bd7f3af1716d7801ae8651189821968cbbbcc17291fb8842e14fdbc71",
  "0039_special_customer_prices_and_approvals.sql": "c0c79cf6bb9fc3a7b7f4730e47ff56b68aaf4456f09590244f3e694081e3f535",
  "0040_hubtel_pos_card_scope.sql": "ce2a661deed3d0b06c5f99f325dbbb75112185ef612748d0c0209a2f7af6a13a",
  "0041_business_payment_gateway_preference.sql": "809d7834054064ea9a698f86de6102309734765b204cea61a7a2f0fc953b6f9c",
  "0042_merchant_payment_gateway_connections.sql": "c05762c5b309b452e0b042c5865cbaf20b8a490b69f28527eb2947b4b43fbb61",
  "0043_gateway_collection_attempts.sql": "6a03745cc906cb4183e586f9c91a075f2591c91a93663259a29b67f78068730c",
  "0044_gateway_sandbox_verification_observations.sql": "99422b970ab5f27ce63a61e26a99e965dfd6f73fd44874a425a440f1084b8266",
  "0045_business_sms_provider_connections.sql": "7abc89023c80bd0c8b6706362287c240014107f112350a42e1a3baba36d05dd0",
  "0046_merchant_gateway_self_service.sql": "d0f636557f24b40caa0706e5b9a9311594e1e77ad7bb340c2507e65bafd62f64",
  "0047_hubtel_checkout_credential_provenance.sql": "f6b6f0fd8626212f52b76edcd0875de244ed3744639a1e0ba66a874532da1c0a",
  "0048_hubtel_merchant_account_reviews.sql": "de3efbd8bcc39fd2e6458530c53f7e41494cf28a39e89ae0e39fd0ffc6660d24",
  "0049_hubtel_pos_notification_inbox.sql": "058ef4d1c59d7f43bc2d7469f697bede9a9ba646096306cca721fd646261e3f3",
  "0050_hubtel_post_settlement_exceptions.sql": "50847ce837765067cea54c83446014c04d209d7de0858e932bf85e6e55587070",
  "0051_hubtel_exception_dual_review.sql": "adad9392552d376a23b4aa3f6fa636b94ae597d94f1feaf46d18c8d184cced03",
  "0052_gateway_portal_test_throttle.sql": "e7edea01c0fc08881377fa8af925b34a58e736c57e84c4bd00a6b1479c52362c",
  "0053_gateway_sandbox_hosted_checkout.sql": "33ae512a431250e9179f0a28db9d767b5c2d7004fb6eb65c678c310abfdef24a",
  "0054_hubtel_sms_connection_tests.sql": "a588e68045568768c2af86235c38bf686a1713309211d700878a03fbba18f384",
  "0055_sale_stock_cost_allocations.sql": "dcd01dadb7046e2241521ab54b4ecaf935c5faeb2ab822657120f711073cc85a",
  "0056_hubtel_cancellation_investigations.sql": "f4f76e4913fbe0a900be0f6afb30b251922e9ed3d0ce6b8074eb5650746803f5",
  "0057_hubtel_cancellation_investigation_events.sql": "ffd7dfba859b2c3d6309e535dd0d79ba4158d943a30d2454f8bf2636f3e32cde",
  "0058_refund_followup_events.sql": "dbd4162812781792f0fbc72fe7a4090d9d49fa1596a53586825f6a44adba1b06",
  "0059_refund_provider_original_order_observations.sql": "0d3457ba5bf2eccf02c149400319903e4325e2d8ce615e8695250b3528b79521",
  "0060_refund_provider_evidence_claim_review.sql": "5f08037a0c813cb87b650bbafc76d50c74269634cf67627bc3eda3247f55991a"
});
export const PROPOSED_0082_EXPANSION=Object.freeze({
 ...PROPOSED_0070_EXPANSION,
 "0071_marketplace_storefronts.sql":"f0a0abe7b1d115b89c553622c2470be68bc10747f1ee44bded62deebb211e13c",
 "0072_marketplace_public_pickup_area.sql":"8ab7b895446cc417680f131090ede12d957644e20c0f909a0b2dfe96259d4318",
 "0073_marketplace_pickup_requests.sql":"e52147f1477cc6994c1e9711ea74a7cff76459190c36945f86e235cf1d954916",
 "0074_marketplace_stock_holds.sql":"135e820545a69c5cdd653205a0cd37748c054486eccd400c2c5cde8f4db68765",
 "0075_marketplace_reserve_at_submission.sql":"7c30d254da0f958542eb11f796a7e0ed87005f5f92fdeeb631ab94c4aaf96d4c",
 "0076_marketplace_pickup_cash_completion.sql":"3529a5deac611081e634348078f3b91f506b33c068fb71c887fde9e5cfbf1f4d",
 "0077_marketplace_pickup_completion_integrity.sql":"2e073c29e4a33e99b00dc44a7c4f7f92ce6b6e8b2162d1eb94744fd713c345ae",
 "0078_marketplace_recipe_hold_basis.sql":"2559ad659f77938b979a8555d3ab59000d90f1a9f1a661d91a30801877e483c0",
 "0079_marketplace_delivery_roster.sql":"54514c2bd10029da825d52658ff783d5a99943f57cbf7bedd5397807d43c5d51",
 "0080_marketplace_delivery_quote_requests.sql":"97dc4b5bba8af2eabe2f5ab03aa4ec3a419f4f6899c339769b5565afcf93b87d",
 "0081_marketplace_delivery_order_reservations.sql":"7a3b5cae788b04b54d8da65043b5749dac319d6c97a0ffb3a3c7351960b6c7a3",
 "0082_commercial_document_email.sql":"e4635624f87bca67f5e326feaeea080e6a36092db6b8e83e621344cab5d66370"
});
export function assessReviewed0082Inventory(files,rows){
 const ledger=assessMigrationLedger(files,rows);
 const sequence=[...files.keys()].map(n=>Number(n.slice(0,4))).sort((a,b)=>a-b);
 const exact=sequence.length===82&&sequence.every((n,i)=>n===i+1)&&
   Object.entries(REVIEWED_0060_BASELINE).every(([name,hash])=>files.get(name)===hash)&&
   Object.entries(PROPOSED_0082_EXPANSION).every(([name,hash])=>files.get(name)===hash);
 // Only the witnessed deployed 60 baseline is proposed. A partially
 // applied expansion (including 64 or 70) must be reviewed separately.
 const baseline=ledger.appliedMigrations===60&&ledger.recordedMigrations===60&&
   ledger.pendingMigrations.length===22&&ledger.pendingMigrations.every(n=>Object.hasOwn(PROPOSED_0082_EXPANSION,n))&&
   ledger.blockers.length===1&&ledger.blockers[0]==='22 bundled migrations are not in the applied ledger';
 const complete=ledger.appliedMigrations===82&&ledger.recordedMigrations===82&&ledger.compatible;
 return {ledger,proposalMatches:exact&&(baseline||complete),
   proposedAction:exact&&baseline?'REVIEW_EXPANSION':exact&&complete?'REVIEW_NOOP':'HOLD',
   authorizedToDeploy:false};
}

export function assessProposed0082(files,rows,sourceCommit){
 const result=assessReviewed0082Inventory(files,rows);
 if(sourceCommit!==REVIEW_SOURCE)return {...result,sourceCommit,proposalMatches:false,proposedAction:'HOLD'};
 return {...result,sourceCommit};
}
