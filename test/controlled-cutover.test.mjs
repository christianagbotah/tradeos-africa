import {test} from 'node:test';
import assert from 'node:assert/strict';
import {controlledCutover,finalSchemaReady} from '../ops/release/controlled-cutover.mjs';
const id={sha:'b'.repeat(40),previousSha:'a'.repeat(40),explicitApproval:true};
function fixture(overrides={}){
 const calls=[],state=[];
 const values={
 preflight:{artifactVerified:true,scope:'tradeos-africa/staging',storageReady:true,offsiteRecoveryReady:true,financeClear:true,migrationEligible:true,targetMigrationRows:64,previousVerified:true},
 backup:{checksumsVerified:true,isolatedRestoresVerified:3,fresh:true,offsiteVerified:true,migrationRows:60},
 recheck:{quiescent:true,financeClear:true,migrationEligible:true,targetMigrationRows:64,sourceCommit:id.sha,migrationRows:60,migrationAction:'APPLY_REHEARSED_EXPANSION'},
 verifySchema:{appliedMigrations:64,compatible:true},
 health:{api:true,web:true,admin:true,public:true,sourceIdentity:true}};
 const ops=Object.fromEntries(['preflight','stage','quiesce','backup','recheck','migrate','verifySchema','activate','restart','health','commit','restore'].map(n=>[n,async()=>{calls.push(n);return values[n]}]));
 ops.journal=async s=>state.push(s.phase);
 return {ops:{...ops,...overrides},calls,state};
}
test('successful cutover runs all gates, backup before migration and commits only after health',async()=>{
 const f=fixture();const result=await controlledCutover(f.ops,id);
 assert.equal(result.committed,true);assert.equal(result.phase,'COMPLETE');
 assert.deepEqual(f.calls,['preflight','stage','quiesce','backup','recheck','migrate','verifySchema','activate','restart','health','commit']);
});
test('storage hold never stages or interrupts live service',async()=>{
 const f=fixture({preflight:async()=>({storageReady:false})});
 await assert.rejects(controlledCutover(f.ops,id),/Preflight/);
 assert.deepEqual(f.calls,[]);assert.equal(f.state.at(-1),'HELD');
});
test('missing or non-boolean offsite preflight evidence holds before interruption',async()=>{
 for(const offsiteRecoveryReady of [undefined,false,"true",1]){
  const f=fixture({preflight:async()=>({artifactVerified:true,scope:'tradeos-africa/staging',storageReady:true,financeClear:true,migrationEligible:true,targetMigrationRows:64,previousVerified:true,offsiteRecoveryReady})});
  await assert.rejects(controlledCutover(f.ops,id),/Preflight/);
  assert.deepEqual(f.calls,[]);assert.equal(f.state.at(-1),'HELD');
 }
});
test('fresh local-only maintenance backup restores service without migration',async()=>{
 for(const offsiteVerified of [undefined,false,"true",1]){
  const f=fixture({backup:async()=>({checksumsVerified:true,isolatedRestoresVerified:3,fresh:true,migrationRows:60,offsiteVerified})});
  await assert.rejects(controlledCutover(f.ops,id),/BACKUP/);
  assert.equal(f.calls.includes('migrate'),false);
  assert.equal(f.calls.includes('activate'),false);
  assert.equal(f.calls.at(-1),'restore');assert.equal(f.state.at(-1),'ROLLED_BACK');
 }
});
test('stale backup resumes previous service without migration',async()=>{
 const f=fixture({backup:async()=>({fresh:false})});
 await assert.rejects(controlledCutover(f.ops,id),/BACKUP/);
 assert.equal(f.calls.includes('migrate'),false);assert.equal(f.calls.at(-1),'restore');
 assert.equal(f.state.at(-1),'ROLLED_BACK');
});
test('partial quiescence failure still restores previous app',async()=>{
 const f=fixture({quiesce:async()=>{throw new Error('partial stop')}});
 await assert.rejects(controlledCutover(f.ops,id),/QUIESCE/);
 assert.equal(f.calls.at(-1),'restore');
});
test('health or migration failure rolls back application, never commits new metadata',async()=>{
 for(const phase of ['migrate','restart','health','commit']){
  const f=fixture({[phase]:async()=>{throw new Error('injected failure')}});
  await assert.rejects(controlledCutover(f.ops,id),/previous application restored/);
  assert.equal(f.calls.at(-1),'restore');
  assert.equal(f.state.at(-1),'ROLLED_BACK');
 }
});
test('rollback failure is an explicit recovery-required state',async()=>{
 const f=fixture({restart:async()=>{throw Error('restart')},restore:async()=>{throw Error('restore')}});
 await assert.rejects(controlledCutover(f.ops,id),AggregateError);
 assert.equal(f.state.at(-1),'RECOVERY_REQUIRED');
});
test('approved no-op schema avoids rerunning migrations',async()=>{
 const f=fixture({backup:async()=>({checksumsVerified:true,isolatedRestoresVerified:3,fresh:true,offsiteVerified:true,migrationRows:64}),recheck:async()=>({quiescent:true,financeClear:true,migrationEligible:true,targetMigrationRows:64,sourceCommit:id.sha,migrationRows:64,migrationAction:'NONE'})});
 await controlledCutover(f.ops,id);
 assert.equal(f.calls.includes('migrate'),false);
});
test('missing explicit approval prevents any operations',async()=>{
 const f=fixture();await assert.rejects(controlledCutover(f.ops,{...id,explicitApproval:false}));
 assert.deepEqual(f.calls,[]);
});

test('explicit reviewed 0081 target binds every gate and requires a complete final ledger',async()=>{
 const target={...id,targetMigrationRows:81};
 const preflight={artifactVerified:true,scope:'tradeos-africa/staging',storageReady:true,offsiteRecoveryReady:true,financeClear:true,migrationEligible:true,previousVerified:true,targetMigrationRows:81};
 const recheck={quiescent:true,financeClear:true,migrationEligible:true,targetMigrationRows:81,sourceCommit:id.sha,migrationRows:60,migrationAction:'APPLY_REHEARSED_EXPANSION'};
 const options={preflight:async()=>preflight,recheck:async()=>recheck,verifySchema:async()=>({appliedMigrations:81,compatible:true})};
 const good=fixture(options);assert.equal((await controlledCutover(good.ops,target)).committed,true);
 for(const patch of [
  {preflight:async()=>({...preflight,targetMigrationRows:64})},
  {recheck:async()=>({...recheck,targetMigrationRows:64})},
  {backup:async()=>({checksumsVerified:true,isolatedRestoresVerified:3,fresh:true,offsiteVerified:true,migrationRows:70})},
  {recheck:async()=>({...recheck,migrationRows:64})},
  {verifySchema:async()=>({appliedMigrations:80,compatible:true})}
 ]){
  const bad=fixture({...options,...patch});
  await assert.rejects(controlledCutover(bad.ops,target));
  assert.equal(bad.calls.includes('activate'),false);
 }
});
test('explicit 0081 no-op cannot rerun migrations and unknown targets fail before I/O',async()=>{
 const preflight={artifactVerified:true,scope:'tradeos-africa/staging',storageReady:true,offsiteRecoveryReady:true,financeClear:true,migrationEligible:true,previousVerified:true,targetMigrationRows:81};
 const f=fixture({preflight:async()=>preflight,backup:async()=>({checksumsVerified:true,isolatedRestoresVerified:3,fresh:true,offsiteVerified:true,migrationRows:81}),recheck:async()=>({quiescent:true,financeClear:true,migrationEligible:true,targetMigrationRows:81,sourceCommit:id.sha,migrationRows:81,migrationAction:'NONE'}),verifySchema:async()=>({appliedMigrations:81,compatible:true})});
 await controlledCutover(f.ops,{...id,targetMigrationRows:81});assert.equal(f.calls.includes('migrate'),false);
 const bad=fixture();await assert.rejects(controlledCutover(bad.ops,{...id,targetMigrationRows:82}));assert.deepEqual(bad.calls,[]);
});

test('final schema requires exact release identity, full reviewed inventory and no remaining migration action',()=>{
 const m={targetMigrationRows:81,expansionEligible:true,migrationAction:'NONE',ledger:{compatible:true,appliedMigrations:81}};
 const report={sourceCommit:id.sha,migration:m};
 assert.equal(finalSchemaReady(report,id.sha,81),true);
 for(const patch of [{expansionEligible:false},{migrationAction:'HOLD'},{migrationAction:'APPLY_REHEARSED_EXPANSION'},{targetMigrationRows:64},{ledger:{compatible:true,appliedMigrations:80}},{ledger:{compatible:false,appliedMigrations:81}}]){
  assert.equal(finalSchemaReady({...report,migration:{...m,...patch}},id.sha,81),false);
 }
 assert.equal(finalSchemaReady({...report,sourceCommit:id.previousSha},id.sha,81),false);
 assert.equal(finalSchemaReady(report,id.sha,82),false);
 assert.equal(finalSchemaReady(null,id.sha,81),false);
});
