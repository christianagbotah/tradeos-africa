/**
 * REVIEW CANDIDATE ONLY. Not imported by installed promotion or activation.
 * Matching this source-level inventory is NOT approval and never changes SQL,
 * runtime, or backup state. Keep the existing gate fail-closed until a separate
 * approved root coordinator upgrade and controlled cutover.
 */
import {assessMigrationLedger} from './check-promotion-migrations.mjs';
export const PROPOSED_0070_EXPANSION=Object.freeze({
  "0061_business_event_feed.sql": "7e8075734c639d3c5ae78372c4b90eafaa4797e23164d0d663df71c8980fcd25",
  "0062_pos_attendant_role.sql": "15865b5ce04e68c9aea83bd8f0a379f3caa117a57b9d190d8d0a94daf39cfc11",
  "0063_pos_attendant_branch_assignments.sql": "0341cbe4eede9f5e17ca282c1ce7db765e29d3108693315190672c277deef845",
  "0064_branch_shift_sale_policy_events.sql": "73b5d0be1b5605dcf70c9c2c63c3ee63bbcb15ac4a8ff9133a81c028e275d3dd",
  "0065_programme_foundation.sql": "a97bce5b17b0a96c71d959e6a3882c4085eaea51671ad67304e304ed486307c4",
  "0066_programme_apprenticeship.sql": "58cbac2fa684597cf78db25c07285f72c6f4a29536fdf3b684e5af8df79845f7",
  "0067_programme_equipment.sql": "7a184e524b61740b2bb2fb960909720474851849a87ea0dbfe5806ebbb52811b",
  "0068_programme_financial_literacy.sql": "567efd79afff39aa1af06f6f6edb346958f9ddb5c24ba4b19e1dbf6ed19ddf95",
  "0069_programme_business_links.sql": "95a6ae633e2be491ad5071701e7fe22bd96bed12c93fb1793029fec4220d19af",
  "0070_internal_event_feed_attempts.sql": "70014eb21271e52517bcb9da9c16f618945225f263d0c6c665b7b157ff0be14c"
});
export function assessProposed0070(files,rows){
 const ledger=assessMigrationLedger(files,rows);
 const inventory=[...files.keys()].map(n=>Number(n.slice(0,4))).sort((a,b)=>a-b);
 const exact=inventory.length===70&&inventory.every((n,i)=>n===i+1)&&
   Object.entries(PROPOSED_0070_EXPANSION).every(([name,hash])=>files.get(name)===hash);
 const count=ledger.appliedMigrations;
 const pending=ledger.pendingMigrations;
 const baseline=[60,64].includes(count)&&ledger.recordedMigrations===count&&
   pending.length===70-count&&pending.every(n=>Object.hasOwn(PROPOSED_0070_EXPANSION,n)&&Number(n.slice(0,4))>count)&&
   ledger.blockers.length===1&&ledger.blockers[0]===pending.length+' bundled migrations are not in the applied ledger';
 const complete=count===70&&ledger.recordedMigrations===70&&ledger.compatible;
 return {ledger,proposalMatches:exact&&(baseline||complete),
  proposedAction:exact&&baseline?'REVIEW_EXPANSION':exact&&complete?'REVIEW_NOOP':'HOLD',
  authorizedToDeploy:false};
}
