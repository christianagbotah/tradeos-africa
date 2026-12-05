import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {inspectMigrationDirectory} from '../ops/release/check-promotion-migrations.mjs';
import {assessExpansion} from '../ops/release/check-signed-release-readiness.mjs';
import {assessProposed0082,PROPOSED_0082_EXPANSION,REVIEWED_0060_BASELINE,REVIEW_SOURCE} from '../ops/release/proposed-expansion-0082.mjs';
const files=inspectMigrationDirectory(fileURLToPath(new URL('../packages/db/migrations',import.meta.url)));
const rows=n=>[...files].filter(([name])=>Number(name.slice(0,4))<=n).map(([migration_name,checksum_sha256])=>({migration_name,checksum_sha256,state:'APPLIED'}));
test('exact review source and all 22 expansion digests match without granting deployment',()=>{
 assert.equal(files.size,82);
 assert.equal(Object.keys(PROPOSED_0082_EXPANSION).length,22);
 for(const n of [60,82]){
  const result=assessProposed0082(files,rows(n),REVIEW_SOURCE);
  assert.equal(result.proposalMatches,true);
  assert.equal(result.proposedAction,n===60?'REVIEW_EXPANSION':'REVIEW_NOOP');
  assert.equal(result.authorizedToDeploy,false);
  assert.equal(assessExpansion(files,rows(n)).migrationAction,'HOLD');
 }
});
test('wrong source and every partial ledger fail closed',()=>{
 assert.equal(assessProposed0082(files,rows(60),'0'.repeat(40)).proposedAction,'HOLD');
 for(let n=0;n<=81;n++)if(n!==60)assert.equal(assessProposed0082(files,rows(n),REVIEW_SOURCE).proposedAction,'HOLD');
});
test('every altered expansion checksum, unknown file and missing file fails closed',()=>{
 for(const name of Object.keys(PROPOSED_0082_EXPANSION)){
  const changed=new Map(files);changed.set(name,'0'.repeat(64));
  assert.equal(assessProposed0082(changed,rows(60),REVIEW_SOURCE).proposedAction,'HOLD');
  const missing=new Map(files);missing.delete(name);
  assert.equal(assessProposed0082(missing,rows(60),REVIEW_SOURCE).proposedAction,'HOLD');
 }
 const extra=new Map(files).set('0083_unreviewed.sql','a'.repeat(64));
 assert.equal(assessProposed0082(extra,rows(60),REVIEW_SOURCE).proposedAction,'HOLD');
});
test('drift, failed state, duplicates and missing baseline rows fail closed',()=>{
 for(const state of ['APPLYING','FAILED']){
  const bad=rows(60);bad[0]={...bad[0],state};
  assert.equal(assessProposed0082(files,bad,REVIEW_SOURCE).proposedAction,'HOLD');
 }
 const bad=rows(60);bad[0]={...bad[0],checksum_sha256:'0'.repeat(64)};
 assert.equal(assessProposed0082(files,bad,REVIEW_SOURCE).proposedAction,'HOLD');
 assert.equal(assessProposed0082(files,[...rows(60),rows(60)[0]],REVIEW_SOURCE).proposedAction,'HOLD');
 assert.equal(assessProposed0082(files,rows(60).slice(1),REVIEW_SOURCE).proposedAction,'HOLD');
});

test('no migration or deployment authorization is conferred by a matched review',()=>{
 const result=assessProposed0082(files,rows(60),REVIEW_SOURCE);
 assert.equal(result.authorizedToDeploy,false);
 assert.equal(assessExpansion(files,rows(60)).migrationAction,'HOLD');
});


test("superseded candidate remains ineligible for this review",()=>{
 assert.equal(assessProposed0082(files,rows(60),"a4bcad9d90e93c023e374588a74423d6fb43a145").proposedAction,"HOLD");
 assert.equal(assessProposed0082(files,rows(82),"a4bcad9d90e93c023e374588a74423d6fb43a145").authorizedToDeploy,false);
});


test('every baseline file remains pinned even if its ledger checksum is altered to match',()=>{
 assert.equal(Object.keys(REVIEWED_0060_BASELINE).length,60);
 for(const [name,digest] of Object.entries(REVIEWED_0060_BASELINE)){
  assert.equal(files.get(name),digest);
  const changed=new Map(files).set(name,'f'.repeat(64));
  for(const n of [60,82]){
   const altered=rows(n).map(r=>r.migration_name===name?{...r,checksum_sha256:'f'.repeat(64)}:r);
   const result=assessProposed0082(changed,altered,REVIEW_SOURCE);
   assert.equal(result.proposedAction,'HOLD');
   assert.equal(result.authorizedToDeploy,false);
  }
 }
});

test("previous consolidated source cannot inherit this exact review",()=>{
 assert.equal(assessProposed0082(files,rows(60),"04267cfb3802d2c2367d7f1c440013193d9ddbc6").proposedAction,"HOLD");
 assert.equal(assessProposed0082(files,rows(82),"04267cfb3802d2c2367d7f1c440013193d9ddbc6").authorizedToDeploy,false);
});

test("immediately preceding candidate cannot inherit refreshed admission",()=>{
 assert.equal(assessProposed0082(files,rows(60),"89d81890afed9a12fdbcb9dd4c280a4d85835260").proposedAction,"HOLD");
 assert.equal(assessProposed0082(files,rows(82),"89d81890afed9a12fdbcb9dd4c280a4d85835260").authorizedToDeploy,false);
});

test('pre-SME consolidated source remains outside refreshed exact review',()=>{
 for(const n of [60,82]){
  const result=assessProposed0082(files,rows(n),'5ccba53a65e3584f4184bf442e82a0cb6d736d3a');
  assert.equal(result.proposedAction,'HOLD');
  assert.equal(result.authorizedToDeploy,false);
 }
});
