/** Review-only exact 0082 inventory. No root installation or activation.
 * The prior 0064 admission remains unchanged. Never use this module as an
 * authorization to deploy, modify data, or skip an independent review.
 */
import {assessMigrationLedger} from './check-promotion-migrations.mjs';
import {PROPOSED_0070_EXPANSION} from './proposed-expansion-0070.mjs';

export const REVIEW_SOURCE='a4bcad9d90e93c023e374588a74423d6fb43a145';
export const PROPOSED_0082_EXPANSION=Object.freeze({
 ...PROPOSED_0070_EXPANSION,
 "0071_marketplace_storefronts.sql":"f0a0abe7b1d115b89c553622c2470be68bc10747f1ee44bded62deebb211e13c",
 "0072_marketplace_public_pickup_area.sql":"8ab7b895446cc417680f131090ede12d957644e20c0f909a0b2dfe96259d4318",
 "0073_marketplace_pickup_requests.sql":"e52147f1477cc6994c1e9711ea74a7cff76459190c36945f86e235cf1d954916",
 "0074_marketplace_stock_holds.sql":"135e820545a69c5cdd653205a0cd37748c054486eccd400c2c5cde8f4db68765",
 "0075_marketplace_reserve_at_submission.sql":"7c30d254da0f958542eb11f796a7e0ed87005f5f92fdeeb631ab94c4aaf96d4c",
 "0076_marketplace_pickup_cash_completion.sql":"3529a5deac611081e634348078f3b91f506b33c068fb71c887fde9e5cfbf1f4d",
 "0077_marketplace_pickup_completion_integrity.sql":"2e073c29e4a33e99b00dc44a7c4f7f92ce6b6e8b2162d1eb94744fd713c345ae",
 "0078_marketplace_recipe_hold_basis.sql":"2559ad659f77938b979a8555d3ab59000d90f1a9f1a661d91a30801877e483c0",
 "0079_marketplace_delivery_roster.sql":"54514c2bd10029da825d52658ff783d5a99943f57cbf7bedd5397807d43c5d51",
 "0080_marketplace_delivery_quote_requests.sql":"97dc4b5bba8af2eabe2f5ab03aa4ec3a419f4f6899c339769b5565afcf93b87d",
 "0081_marketplace_delivery_order_reservations.sql":"7a3b5cae788b04b54d8da65043b5749dac319d6c97a0ffb3a3c7351960b6c7a3",
 "0082_commercial_document_email.sql":"e4635624f87bca67f5e326feaeea080e6a36092db6b8e83e621344cab5d66370"
});
export function assessReviewed0082Inventory(files,rows){
 const ledger=assessMigrationLedger(files,rows);
 const sequence=[...files.keys()].map(n=>Number(n.slice(0,4))).sort((a,b)=>a-b);
 const exact=sequence.length===82&&sequence.every((n,i)=>n===i+1)&&
   Object.entries(PROPOSED_0082_EXPANSION).every(([name,hash])=>files.get(name)===hash);
 // Only the witnessed deployed 60 baseline is proposed. A partially
 // applied expansion (including 64 or 70) must be reviewed separately.
 const baseline=ledger.appliedMigrations===60&&ledger.recordedMigrations===60&&
   ledger.pendingMigrations.length===22&&ledger.pendingMigrations.every(n=>Object.hasOwn(PROPOSED_0082_EXPANSION,n))&&
   ledger.blockers.length===1&&ledger.blockers[0]==='22 bundled migrations are not in the applied ledger';
 const complete=ledger.appliedMigrations===82&&ledger.recordedMigrations===82&&ledger.compatible;
 return {ledger,proposalMatches:exact&&(baseline||complete),
   proposedAction:exact&&baseline?'REVIEW_EXPANSION':exact&&complete?'REVIEW_NOOP':'HOLD',
   authorizedToDeploy:false};
}

export function assessProposed0082(files,rows,sourceCommit){
 const result=assessReviewed0082Inventory(files,rows);
 if(sourceCommit!==REVIEW_SOURCE)return {...result,sourceCommit,proposalMatches:false,proposedAction:'HOLD'};
 return {...result,sourceCommit};
}
