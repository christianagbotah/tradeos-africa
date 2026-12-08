/** Non-executable Christmas release evidence assessment.
 * This module is deliberately not imported by any installed admission or
 * activation entrypoint. Boolean claims are inputs for review, not signatures.
 * Never turn this report into an authorization token.
 */
import {assessProposed0097,REVIEW_SOURCE,REVIEW_TREE} from './proposed-expansion-0097.mjs';
import {assessFinanceSnapshot} from './check-promotion-finance.mjs';
import {PromotionRejected} from './check-promotion-migrations.mjs';

export function assessChristmasReleaseReview({files,rows,sourceCommit,sourceTree,counts,invalidScopes,backup,storage,evidence}){
 const migration=assessProposed0097(files,rows,sourceCommit,sourceTree);
 const finance=assessFinanceSnapshot(counts);
 if(!Number.isSafeInteger(invalidScopes)||invalidScopes<0||invalidScopes>counts.unpublishedOutboxEvents)
  throw new PromotionRejected('Invalid internal event scope count');
 const blockers=[];
 if(!migration.proposalMatches)blockers.push('EXACT_MIGRATION_INVENTORY');
 if(finance.blockers.some(x=>x.check!=='unpublishedOutboxEvents'))blockers.push('UNRESOLVED_FINANCE');
 if(invalidScopes!==0)blockers.push('INVALID_EVENT_SCOPE');
 // Existing unpublished rows cannot be fabricated into durable receipts.
 if(counts.unpublishedOutboxEvents!==0)blockers.push('INTERNAL_EVENT_RECONCILIATION');
 const backupReady=backup?.checksumsVerified===true&&backup.isolatedRestoresVerified===3&&
  backup.migrationRows===migration.ledger.appliedMigrations&&Number.isFinite(backup.ageSeconds)&&backup.ageSeconds>=0&&backup.ageSeconds<=3600;
 if(!backupReady)blockers.push('FRESH_LOCAL_RESTORE');
 if(!backupReady||backup?.offsiteVerified!==true)blockers.push('INDEPENDENT_OFFSITE_RESTORE');
 if(storage?.capacityPolicyPassed!==true)blockers.push('VPS_CAPACITY');
 const exactEvidence=evidence?.sourceCommit===REVIEW_SOURCE&&evidence?.sourceTree===REVIEW_TREE;
 const gates=[
  ['integratedCiPassed','INTEGRATED_CI'],
  ['merchantBrowserPassed','MERCHANT_BROWSER'],
  ['nativePreviewPassed','NATIVE_PREVIEWS'],
  ['previousRuntimeRehearsalPassed','PREVIOUS_RUNTIME_REHEARSAL'],
  ['independentReviewVerified','INDEPENDENT_REVIEW'],
  ['signedMainProvenanceVerified','SIGNED_MAIN_PROVENANCE'],
  ['rootAdmissionUpgradeReviewed','ROOT_ADMISSION_UPGRADE'],
  ['realMerchantAndDeviceAcceptance','REAL_MERCHANT_DEVICE_ACCEPTANCE'],
  ['providerAcceptanceVerified','PROVIDER_ACCEPTANCE'],
 ];
 for(const [name,label] of gates)if(!exactEvidence||evidence[name]!==true)blockers.push(label);
 return {sourceCommit,sourceTree,migration,finance,backupReady,blockers,
  reviewEvidenceComplete:blockers.length===0,reviewOnly:true,authorizedToDeploy:false};
}
