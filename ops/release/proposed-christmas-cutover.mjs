/** Proposed 0097 cutover orchestration contract, with no production adapter.
 * A reviewed root adapter must verify signed current-main identity, locks,
 * independent approval, actual storage/backup/restore and the maintenance fence.
 * This module is not imported by installed tools and executes no I/O itself.
 */
export class ChristmasCutoverRejected extends Error {}
const hex40=/^[a-f0-9]{40}$/;
const operations=['journal','preflight','stage','fence','verifyFence','backup','recheck','migrate','verifySchema','reconcileInternalEvents','activate','restart','health','commit','releaseFence','restore'];
const requireClear=(condition,message)=>{if(!condition)throw new ChristmasCutoverRejected(message);};
const count=v=>Number.isSafeInteger(v)&&v>=0;
function exact(report,id){return report?.sourceCommit===id.sha&&report.sourceTree===id.tree&&report.targetMigrationRows===96;}
function finance(report){return report?.externalFinanceClear===true&&report.invalidEventScopes===0&&count(report.unpublishedEvents);}
function schema(report,id){return exact(report,id)&&report?.exactInventoryVerified===true&&report.appliedMigrations===96&&report.migrationAction==='NONE'&&report.compatible===true;}
export async function controlledChristmasCutover(ops,id){
 requireClear(id&&hex40.test(id.sha)&&hex40.test(id.tree)&&hex40.test(id.previousSha)&&id.sha!==id.previousSha&&id.explicitApproval===true&&operations.every(k=>typeof ops?.[k]==='function'),'Missing exact release identity, approval or adapter');
 const state={sha:id.sha,tree:id.tree,previousSha:id.previousSha,phase:'PREFLIGHT',migrationStarted:false,reconciliationStarted:false,fenceMayBeHeld:false,commitStarted:false,committed:false};
 const advance=async phase=>{state.phase=phase;await ops.journal({...state});};
 const checkFence=async()=>requireClear((await ops.verifyFence(id))?.merchantWritesBlocked===true,'Merchant-write fence not verified');
 try{
  await advance('PREFLIGHT');
  const pre=await ops.preflight(id);
  requireClear(exact(pre,id)&&pre.scope==='tradeos-africa/staging'&&pre.signedMainVerified===true&&pre.independentReviewVerified===true&&pre.installedAdmissionVerified===true&&pre.storageReady===true&&pre.previousRuntimeQualified===true&&pre.previousVerified===true&&pre.exactInventoryVerified===true&&[60,96].includes(pre.appliedMigrations)&&finance(pre),'Preflight held');
  requireClear(pre.migrationAction===(pre.appliedMigrations===60?'APPLY_REHEARSED_EXPANSION':'NONE'),'Migration action mismatch');
  await advance('STAGE');await ops.stage(id);
  state.fenceMayBeHeld=true;
  await advance('FENCE');await ops.fence(id);await checkFence();
  await advance('BACKUP');
  const backup=await ops.backup(id);
  requireClear(backup?.checksumsVerified===true&&backup.isolatedRestoresVerified===3&&backup.offsiteRestoreVerified===true&&backup.createdUnderFence===true&&backup.migrationRows===pre.appliedMigrations&&Number.isFinite(backup.ageSeconds)&&backup.ageSeconds>=0&&backup.ageSeconds<=3600,'Fresh independently restored backup required');
  await advance('RECHECK');await checkFence();
  const current=await ops.recheck(id);
  requireClear(exact(current,id)&&finance(current)&&current.exactInventoryVerified===true&&current.appliedMigrations===pre.appliedMigrations&&current.migrationAction===pre.migrationAction,'Quiescent snapshot differs from approved ledger');
  if(current.migrationAction==='APPLY_REHEARSED_EXPANSION'){
   state.migrationStarted=true;await advance('MIGRATE');await checkFence();await ops.migrate(id);
  }
  await advance('VERIFY_SCHEMA');await checkFence();
  requireClear(schema(await ops.verifySchema(id),id),'Final ledger does not match exact approved inventory');
  await advance('RECONCILE_INTERNAL_EVENTS');await checkFence();state.reconciliationStarted=true;
  // Adapter must use canonical internal consumer. Its receipt proof must bind
  // exact event identities, not a count or manual publication timestamp.
  const receipt=await ops.reconcileInternalEvents(id,current.unpublishedEvents);
  requireClear(exact(receipt,id)&&receipt.originalEvents===current.unpublishedEvents&&receipt.durableReceipts===current.unpublishedEvents&&receipt.exactEventIdentityVerified===true&&receipt.financialRowsUnchanged===true&&receipt.unpublishedEvents===0&&receipt.externalFinanceClear===true,'Internal event delivery not proven');
  await advance('ACTIVATE');await checkFence();await ops.activate(id);
  await advance('RESTART');await ops.restart(id);
  await advance('HEALTH');await checkFence();
  const health=await ops.health(id);
  requireClear(exact(health,id)&&health.api===true&&health.web===true&&health.admin===true&&health.publicRoute===true&&health.sourceIdentity===true&&health.unpublishedEvents===0&&health.externalFinanceClear===true,'New runtime health or reconciliation failed');
  await advance('COMMIT');await checkFence();state.commitStarted=true;await ops.commit(id);state.committed=true;
  // If releasing the fence fails after committing, retain the new runtime
  // and report operator recovery. Do not restore historical DB records.
  await advance('RELEASE_FENCE');await ops.releaseFence(id);
  state.fenceMayBeHeld=false;await advance('COMPLETE');return {...state};
 }catch(error){
  if(state.fenceMayBeHeld&&!state.commitStarted){
   const failed=state.phase;
   try{
    // Restore previous application only. Adapter must maintain fence until
    // previous runtime/ledger health is verified; never roll back SQL data.
    const restored=await ops.restore(id,{...state});
    requireClear(restored?.previousRuntimeHealthy===true&&restored.databaseNotRewound===true&&restored.merchantWritesBlocked===true,'Rollback evidence incomplete');
    // After schema expansion or attempted migration, keep writes fenced
    // until independent operator verifies any partially applied boundary.
    if(state.migrationStarted||state.reconciliationStarted){await advance('RECOVERY_REQUIRED');}
    else{await ops.releaseFence(id);state.fenceMayBeHeld=false;await advance('ROLLED_BACK');}
   }catch(recovery){
    state.phase='RECOVERY_REQUIRED';try{await ops.journal({...state});}catch{}
    throw new AggregateError([error,recovery],'Cutover recovery required; keep merchant writes fenced');
   }
   throw new ChristmasCutoverRejected('Cutover failed at '+failed,{cause:error});
  }
  if(state.committed||state.fenceMayBeHeld){state.phase='RECOVERY_REQUIRED';try{await ops.journal({...state});}catch{}}
  else{try{await advance('HELD');}catch{}}
  throw error;
 }
}
