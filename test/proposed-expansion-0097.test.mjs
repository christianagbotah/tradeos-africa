import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inspectMigrationDirectory} from '../ops/release/check-promotion-migrations.mjs';
import {assessExpansion} from '../ops/release/check-signed-release-readiness.mjs';
import {assessProposed0097,REVIEW_SOURCE,REVIEW_TREE,REVIEW_INVENTORY} from '../ops/release/proposed-expansion-0097.mjs';
import {fileURLToPath} from 'node:url';
const files=inspectMigrationDirectory(fileURLToPath(new URL('../packages/db/migrations',import.meta.url)));
const all=[...files].map(([migration_name,checksum_sha256])=>({migration_name,checksum_sha256,state:'APPLIED'}));
const rows=all.filter(r=>Number(r.migration_name.slice(0,4))<=60);
const review=(f=files,r=rows,s=REVIEW_SOURCE,t=REVIEW_TREE)=>assessProposed0097(f,r,s,t);
test('exact 96-file inventory preserves all previous SQL and requires review only',()=>{
 assert.deepEqual(Object.fromEntries(files),REVIEW_INVENTORY);assert.equal(files.size,96);assert.equal(rows.length,60);
 assert.equal([...files].some(([n])=>n.startsWith('0083_')),false);
 assert.equal(review().proposedAction,'REVIEW_EXPANSION');assert.equal(review().authorizedToDeploy,false);
 assert.equal(review(files,all).proposedAction,'REVIEW_NOOP');assert.equal(review(files,all).authorizedToDeploy,false);
 assert.equal(assessExpansion(files,rows).migrationAction,'HOLD');
});
test('source, tree, drift, partial or failed migrations cannot match proposal',()=>{
 const wrong=new Map(files);wrong.set('0094_customer_stock_reservations.sql','0'.repeat(64));
 const missing=new Map(files);missing.delete('0097_returnable_container_handovers.sql');
 const extra=new Map(files);extra.set('0098_extra.sql','1'.repeat(64));
 for(const v of [review(wrong),review(missing),review(extra),review(files,rows,'0'.repeat(40)),review(files,rows,REVIEW_SOURCE,'0'.repeat(40)),review(files,[...rows,all.find(x=>x.migration_name.startsWith('0061_'))]),review(files,rows.map((r,i)=>i===0?{...r,state:'FAILED'}:r)),review(files,rows.map((r,i)=>i===0?{...r,checksum_sha256:'0'.repeat(64)}:r))]){
  assert.equal(v.proposedAction,'HOLD');assert.equal(v.authorizedToDeploy,false);
 }
});
