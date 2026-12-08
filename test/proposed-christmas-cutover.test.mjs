import {test} from 'node:test';
import assert from 'node:assert/strict';
import {controlledChristmasCutover} from '../ops/release/proposed-christmas-cutover.mjs';
const id={sha:'a'.repeat(40),tree:'b'.repeat(40),previousSha:'c'.repeat(40),explicitApproval:true};
const exact={sourceCommit:id.sha,sourceTree:id.tree,targetMigrationRows:96};
function fixture(overrides={}){
 const calls=[],journal=[];
 const finance={externalFinanceClear:true,invalidEventScopes:0,unpublishedEvents:6};
 const reports={
  preflight:{...exact,...finance,scope:'tradeos-africa/staging',signedMainVerified:true,independentReviewVerified:true,installedAdmissionVerified:true,storageReady:true,previousRuntimeQualified:true,previousVerified:true,exactInventoryVerified:true,appliedMigrations:60,migrationAction:'APPLY_REHEARSED_EXPANSION'},
  verifyFence:{merchantWritesBlocked:true},
  backup:{checksumsVerified:true,isolatedRestoresVerified:3,offsiteRestoreVerified:true,createdUnderFence:true,migrationRows:60,ageSeconds:1},
  recheck:{...exact,...finance,exactInventoryVerified:true,appliedMigrations:60,migrationAction:'APPLY_REHEARSED_EXPANSION'},
  verifySchema:{...exact,exactInventoryVerified:true,appliedMigrations:96,migrationAction:'NONE',compatible:true},
  reconcileInternalEvents:{...exact,originalEvents:6,durableReceipts:6,exactEventIdentityVerified:true,financialRowsUnchanged:true,unpublishedEvents:0,externalFinanceClear:true},
  health:{...exact,api:true,web:true,admin:true,publicRoute:true,sourceIdentity:true,unpublishedEvents:0,externalFinanceClear:true},
  restore:{previousRuntimeHealthy:true,databaseNotRewound:true,merchantWritesBlocked:true},
 };
 const ops=Object.fromEntries(['preflight','stage','fence','verifyFence','backup','recheck','migrate','verifySchema','reconcileInternalEvents','activate','restart','health','commit','releaseFence','restore'].map(k=>[k,async()=>{calls.push(k);return {...reports[k],...overrides[k]}}]));
 ops.journal=async s=>journal.push(s.phase);
 return {ops,calls,journal,reports};
}
test('full fenced sequence verifies exact schema and durable receipts before opening merchant writes',async()=>{
 const f=fixture();const state=await controlledChristmasCutover(f.ops,id);
 assert.equal(state.phase,'COMPLETE');assert.equal(state.committed,true);
 assert.deepEqual(f.calls.filter(k=>k!=='verifyFence'),['preflight','stage','fence','backup','recheck','migrate','verifySchema','reconcileInternalEvents','activate','restart','health','commit','releaseFence']);
});
test('missing provenance, independent review, storage, recovery or exact inventory cannot start cutover',async()=>{
 for(const key of ['signedMainVerified','independentReviewVerified','installedAdmissionVerified','storageReady','previousRuntimeQualified','exactInventoryVerified']){
  const f=fixture({preflight:{[key]:false}});await assert.rejects(()=>controlledChristmasCutover(f.ops,id));assert.deepEqual(f.calls,['preflight']);assert.equal(f.journal.at(-1),'HELD');
 }
 const f=fixture();await assert.rejects(()=>controlledChristmasCutover(f.ops,{...id,explicitApproval:false}));assert.equal(f.calls.length,0);
});
test('invalid fence or local-only backup prevents SQL and restores previous service',async()=>{
 for(const o of [{verifyFence:{merchantWritesBlocked:false}},{backup:{offsiteRestoreVerified:false}},{backup:{ageSeconds:3601}}]){
  const f=fixture(o);await assert.rejects(()=>controlledChristmasCutover(f.ops,id));assert.ok(!f.calls.includes('migrate'));assert.ok(f.calls.includes('restore'));assert.equal(f.journal.at(-1),'ROLLED_BACK');
 }
});
test('partial migration or invalid receipt keeps merchant writes fenced after application rollback',async()=>{
 for(const o of [{verifySchema:{appliedMigrations:95}},{reconcileInternalEvents:{exactEventIdentityVerified:false}},{reconcileInternalEvents:{financialRowsUnchanged:false}},{reconcileInternalEvents:{unpublishedEvents:1}},{health:{sourceIdentity:false}}]){
  const f=fixture(o);await assert.rejects(()=>controlledChristmasCutover(f.ops,id));assert.ok(f.calls.includes('restore'));assert.ok(!f.calls.includes('releaseFence'));assert.ok(!f.calls.includes('commit'));assert.equal(f.journal.at(-1),'RECOVERY_REQUIRED');
 }
});
test('already-complete exact schema skips migration; wrong final identity holds',async()=>{
 const noOp={preflight:{appliedMigrations:96,migrationAction:'NONE'},backup:{migrationRows:96},recheck:{appliedMigrations:96,migrationAction:'NONE'}};
 const f=fixture(noOp);await controlledChristmasCutover(f.ops,id);assert.ok(!f.calls.includes('migrate'));
 const bad=fixture({...noOp,verifySchema:{sourceTree:'d'.repeat(40)}});await assert.rejects(()=>controlledChristmasCutover(bad.ops,id));assert.ok(!bad.calls.includes('activate'));
});
test('failure releasing fence after commit never restores previous runtime or historical database',async()=>{
 const f=fixture();f.ops.releaseFence=async()=>{throw Error('fence error')};
 await assert.rejects(()=>controlledChristmasCutover(f.ops,id));assert.ok(f.calls.includes('commit'));assert.ok(!f.calls.includes('restore'));assert.equal(f.journal.at(-1),'RECOVERY_REQUIRED');
});

test('reconciliation failure on an already-expanded schema also holds writes for review',async()=>{
 const f=fixture({preflight:{appliedMigrations:96,migrationAction:'NONE'},backup:{migrationRows:96},recheck:{appliedMigrations:96,migrationAction:'NONE'},reconcileInternalEvents:{financialRowsUnchanged:false}});
 await assert.rejects(()=>controlledChristmasCutover(f.ops,id));
 assert.ok(!f.calls.includes('migrate'));assert.ok(f.calls.includes('restore'));assert.ok(!f.calls.includes('releaseFence'));assert.equal(f.journal.at(-1),'RECOVERY_REQUIRED');
});
test('ambiguous metadata commit failure holds the fence without attempting a second activation',async()=>{
 const f=fixture();f.ops.commit=async()=>{throw Error('commit outcome uncertain')};
 await assert.rejects(()=>controlledChristmasCutover(f.ops,id));assert.ok(!f.calls.includes('releaseFence'));assert.ok(!f.calls.includes('restore'));assert.equal(f.journal.at(-1),'RECOVERY_REQUIRED');
});
