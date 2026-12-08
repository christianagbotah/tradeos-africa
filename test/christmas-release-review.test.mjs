import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {inspectMigrationDirectory} from '../ops/release/check-promotion-migrations.mjs';
import {FINANCE_QUERIES} from '../ops/release/check-promotion-finance.mjs';
import {assessExpansion} from '../ops/release/check-signed-release-readiness.mjs';
import {REVIEW_SOURCE,REVIEW_TREE} from '../ops/release/proposed-expansion-0097.mjs';
import {assessChristmasReleaseReview} from '../ops/release/christmas-release-review.mjs';
const files=inspectMigrationDirectory(fileURLToPath(new URL('../packages/db/migrations',import.meta.url)));
const rows=[...files].filter(([n])=>Number(n.slice(0,4))<=60).map(([migration_name,checksum_sha256])=>({migration_name,checksum_sha256,state:'APPLIED'}));
const counts=Object.fromEntries(FINANCE_QUERIES.map(([k])=>[k,0]));
const evidence={sourceCommit:REVIEW_SOURCE,sourceTree:REVIEW_TREE,integratedCiPassed:true,merchantBrowserPassed:true,nativePreviewPassed:true,previousRuntimeRehearsalPassed:true,independentReviewVerified:true,signedMainProvenanceVerified:true,rootAdmissionUpgradeReviewed:true,realMerchantAndDeviceAcceptance:true,providerAcceptanceVerified:true};
const input={files,rows,sourceCommit:REVIEW_SOURCE,sourceTree:REVIEW_TREE,counts,invalidScopes:0,backup:{checksumsVerified:true,isolatedRestoresVerified:3,migrationRows:60,ageSeconds:1,offsiteVerified:true},storage:{capacityPolicyPassed:true},evidence};
test('even complete synthetic evidence cannot authorize activation; installed gate still HOLD',()=>{
 const r=assessChristmasReleaseReview(input);
 assert.equal(r.reviewEvidenceComplete,true);assert.equal(r.authorizedToDeploy,false);assert.equal(assessExpansion(files,rows).migrationAction,'HOLD');
});
test('each missing exact-source review or acceptance gate remains blocking',()=>{
 for(const [key,v] of Object.entries(evidence)){
  const r=assessChristmasReleaseReview({...input,evidence:{...evidence,[key]:typeof v==='boolean'?false:'0'.repeat(40)}});
  assert.equal(r.reviewEvidenceComplete,false,key);assert.equal(r.authorizedToDeploy,false);
 }
});
test('pending finance or internal events, stale/offsite backup, capacity and wrong source all block',()=>{
 for(const [change,code] of [
  [{counts:{...counts,pendingRefunds:1}},'UNRESOLVED_FINANCE'],
  [{counts:{...counts,unpublishedOutboxEvents:6}},'INTERNAL_EVENT_RECONCILIATION'],
  [{counts:{...counts,unpublishedOutboxEvents:6},invalidScopes:1},'INVALID_EVENT_SCOPE'],
  [{backup:{...input.backup,ageSeconds:3601}},'FRESH_LOCAL_RESTORE'],
  [{backup:{...input.backup,offsiteVerified:false}},'INDEPENDENT_OFFSITE_RESTORE'],
  [{storage:{capacityPolicyPassed:false}},'VPS_CAPACITY'],
  [{sourceCommit:'0'.repeat(40)},'EXACT_MIGRATION_INVENTORY'],
  [{rows:[...rows,{migration_name:'0061_business_event_feed.sql',checksum_sha256:files.get('0061_business_event_feed.sql'),state:'APPLIED'}]},'EXACT_MIGRATION_INVENTORY'],
 ]){
  const r=assessChristmasReleaseReview({...input,...change});
  assert.ok(r.blockers.includes(code),code);assert.equal(r.authorizedToDeploy,false);
 }
});
