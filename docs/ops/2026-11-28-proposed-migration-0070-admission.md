# Proposed migration 0070 admission — review only

This candidate is **not approval to migrate**. The existing installed coordinator continues to admit only the earlier exact migration inventory. The proposed checker is pure and is deliberately not imported by the active gate.

## Scope and evidence
- Candidate source revision: `1bb967029f19422048f69053d7d98c417b6a6e15`.
- The existing four migration additions (0061–0064) plus six new migrations are pinned to their exact SHA-256 digests. The proposed checker rejects partial, failed, missing, unexpected or checksum-drifted ledgers and never authorizes deployment.
- #305 combined programme tests and #309 upgrade rehearsal passed. The rehearsal restores a synthetic 60-migration database, upgrades to 70, compares existing table fingerprints, verifies repeat application, tests scoped foreign keys, and asserts no programme or retry-state backfill.
- New migrations create programme organisation, beneficiary, training, equipment, literacy and link tables; 0066 adds a unique constraint to the new enrolment table; 0070 adds durable delivery attempt state. None authorizes programme provisioning, publishes financial events or activates an external service.
- Signed runtime candidate 46165178622 passed; installed intake verified attestation and checksums and correctly returned HOLD. No live migration or activation occurred.

## Required independent review and deployment controls
1. Review the exact ten migration files and their dependency/rollback boundaries. Review role/consent, participant ownership and new foreign-key deletion behavior, not only SQL syntax.
2. Review worker enablement, real destination receipts, retry/review semantics and branch scope. Preserve historical unpublished events until a real verified delivery.
3. Complete combined CI and signed exact-main artifact after all required integrations. Preserve the independent review and physical-device acceptance requirements.
4. Obtain separate reviewed approval for the root-installed intake, cutover coordinator and backup-evidence verifier changes. The proposed checker alone is insufficient. Coordinate exact admitted 60/64 -> 70 and 70 no-op paths, reject partial ledgers, and test rollback after migration and after restart.
5. Verify fresh isolated backup/restore and offsite recovery evidence; maintain capacity, provenance, active/rollback identities and financial gates. Apply only via the trusted signed activation entrypoint with explicit approval, maintenance and quiescence; keep existing runtime recoverable. Do not modify the migration ledger manually.
6. Verify actual authenticated role/branch health, reconciliation, event delivery and native device acceptance before certifying launch. Real programme provisioning and outbox worker activation are separate reviewed opt-in actions.

This document contains only source-level evidence; operational/customer records and credentials remain outside the public repository.
