import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {inspectMigrationDirectory} from '../ops/release/check-promotion-migrations.mjs';
import {assessExpansion} from '../ops/release/check-signed-release-readiness.mjs';
import {assessProposed0070,PROPOSED_0070_EXPANSION} from '../ops/release/proposed-expansion-0070.mjs';
const bundled=inspectMigrationDirectory(fileURLToPath(new URL('../packages/db/migrations',import.meta.url)));
const files=new Map([...bundled].filter(([name])=>Number(name.slice(0,4))<=70));
test("unapproved marketplace schema is never admitted by the 0070 proposal",()=>{assert.equal(bundled.size,75);assert.equal(assessProposed0070(bundled,rows(60)).proposedAction,"HOLD");});
const rows=n=>[...files].filter(([name])=>Number(name.slice(0,4))<=n).map(([migration_name,checksum_sha256])=>({migration_name,checksum_sha256,state:'APPLIED'}));
test('exact 60 or 64 baseline and 70 final ledger can only be proposed for review',()=>{
 assert.equal(Object.keys(PROPOSED_0070_EXPANSION).length,10);
 for(const n of [60,64,70]){
  const result=assessProposed0070(files,rows(n));
  assert.equal(result.proposalMatches,true);
  assert.equal(result.proposedAction,n===70?'REVIEW_NOOP':'REVIEW_EXPANSION');
  assert.equal(result.authorizedToDeploy,false);
  assert.equal(assessExpansion(files,rows(n)).migrationAction,'HOLD');
 }
});
test('refuses drift, partial states, missing, extra or substituted migrations',()=>{
 for(const n of [59,61,62,63,65,66,67,68,69])assert.equal(assessProposed0070(files,rows(n)).proposedAction,'HOLD');
 for(const name of Object.keys(PROPOSED_0070_EXPANSION)){
  const changed=new Map(files);changed.set(name,'0'.repeat(64));
  assert.equal(assessProposed0070(changed,rows(60)).proposedAction,'HOLD');
 }
 const extra=new Map(files).set('0071_unreviewed.sql','a'.repeat(64));
 assert.equal(assessProposed0070(extra,rows(60)).proposedAction,'HOLD');
 const missing=new Map(files);missing.delete('0065_programme_foundation.sql');
 assert.equal(assessProposed0070(missing,rows(60)).proposedAction,'HOLD');
 const drift=rows(60);drift[0]={...drift[0],checksum_sha256:'0'.repeat(64)};
 assert.equal(assessProposed0070(files,drift).proposedAction,'HOLD');
 const failed=rows(60);failed[0]={...failed[0],state:'FAILED'};
 assert.equal(assessProposed0070(files,failed).proposedAction,'HOLD');
});
