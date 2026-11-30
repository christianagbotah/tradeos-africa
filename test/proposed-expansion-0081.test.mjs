import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {inspectMigrationDirectory} from '../ops/release/check-promotion-migrations.mjs';
import {assessExpansion} from '../ops/release/check-signed-release-readiness.mjs';
import {assessProposed0081,PROPOSED_0081_EXPANSION,REVIEW_SOURCE} from '../ops/release/proposed-expansion-0081.mjs';
const files=inspectMigrationDirectory(fileURLToPath(new URL('../packages/db/migrations',import.meta.url)));
const rows=n=>[...files].filter(([name])=>Number(name.slice(0,4))<=n).map(([migration_name,checksum_sha256])=>({migration_name,checksum_sha256,state:'APPLIED'}));
test('exact signed source and all 21 expansion digests match without granting deployment',()=>{
 assert.equal(files.size,81);
 assert.equal(Object.keys(PROPOSED_0081_EXPANSION).length,21);
 for(const n of [60,81]){
  const result=assessProposed0081(files,rows(n),REVIEW_SOURCE);
  assert.equal(result.proposalMatches,true);
  assert.equal(result.proposedAction,n===60?'REVIEW_EXPANSION':'REVIEW_NOOP');
  assert.equal(result.authorizedToDeploy,false);
  assert.equal(assessExpansion(files,rows(n)).migrationAction,'HOLD');
 }
});
test('wrong source and every partial ledger fail closed',()=>{
 assert.equal(assessProposed0081(files,rows(60),'0'.repeat(40)).proposedAction,'HOLD');
 for(let n=0;n<=80;n++)if(n!==60)assert.equal(assessProposed0081(files,rows(n),REVIEW_SOURCE).proposedAction,'HOLD');
});
test('every altered expansion checksum, unknown file and missing file fails closed',()=>{
 for(const name of Object.keys(PROPOSED_0081_EXPANSION)){
  const changed=new Map(files);changed.set(name,'0'.repeat(64));
  assert.equal(assessProposed0081(changed,rows(60),REVIEW_SOURCE).proposedAction,'HOLD');
  const missing=new Map(files);missing.delete(name);
  assert.equal(assessProposed0081(missing,rows(60),REVIEW_SOURCE).proposedAction,'HOLD');
 }
 const extra=new Map(files).set('0082_unreviewed.sql','a'.repeat(64));
 assert.equal(assessProposed0081(extra,rows(60),REVIEW_SOURCE).proposedAction,'HOLD');
});
test('drift, failed state, duplicates and missing baseline rows fail closed',()=>{
 for(const state of ['APPLYING','FAILED']){
  const bad=rows(60);bad[0]={...bad[0],state};
  assert.equal(assessProposed0081(files,bad,REVIEW_SOURCE).proposedAction,'HOLD');
 }
 const bad=rows(60);bad[0]={...bad[0],checksum_sha256:'0'.repeat(64)};
 assert.equal(assessProposed0081(files,bad,REVIEW_SOURCE).proposedAction,'HOLD');
 assert.equal(assessProposed0081(files,[...rows(60),rows(60)[0]],REVIEW_SOURCE).proposedAction,'HOLD');
 assert.equal(assessProposed0081(files,rows(60).slice(1),REVIEW_SOURCE).proposedAction,'HOLD');
});

test('explicit candidate admission still requires exact checksums and complete baseline or final state',()=>{
 for(const n of [60,81]){
  const r=assessExpansion(files,rows(n),'0081');
  assert.equal(r.targetMigrationRows,81);
  assert.equal(r.migrationAction,n===60?'APPLY_REHEARSED_EXPANSION':'NONE');
 }
 for(const n of [61,64,70,80])assert.equal(assessExpansion(files,rows(n),'0081').migrationAction,'HOLD');
 assert.throws(()=>assessExpansion(files,rows(60),'0082'));
 const altered=new Map(files);altered.set('0081_marketplace_delivery_order_reservations.sql','0'.repeat(64));
 assert.equal(assessExpansion(altered,rows(60),'0081').migrationAction,'HOLD');
});
