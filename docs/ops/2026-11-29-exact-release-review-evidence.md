# Review-only release evidence: exact 0081 and schema-0060 maintenance

The previous 0070 policy wiring remains in historical draft commit d8709f6ef420f53a03839515463f278d9889873d (and original draft parent 946daa2c889c134da1542122fec926defedb87c8). It is superseded as a release target by main's 81 migrations and is NOT approved for root installation. Do not mix the old 0070-only coordinator and inventory assumptions with the 0081 runtime.

## Current candidates

- Main 322f1943a1a25b6f3a78a60011f4bf79d92f4cec: CI 46211967960, signed release 46211968034 passed; installed VPS intake verified cryptographic attestation, final report not captured. Quotation and proforma print tests passed in #352.
- Maintenance ee80d53a41485fb110ca6ca2d1d18b85a2df9438: CI 46214132815, print visual QA 46214309498, attested nondeployable proof 46214127723 all passed. Exact 0060 migration tree c26302f9cff05b16fd46eea6c3452e5a518fdd9c unchanged. All four desktop/mobile browser print PDFs include company logo. This candidate has no newer server PDF API.
- Previous deployed source 46ab0a6856a7214d90653a770705d8f6b5be23e7 remains live. No approved deployment of either candidate.

## Exact rollback rehearsal

The added workflow checks out the exact main and previous runtime by SHA. It checks the original 60 migration files against candidate bytes, applies the exact 0081 inventory using the real migration runner to isolated PostgreSQL 18, runs the old API integration suite and builds it, checks the ledger afterward. It does not amend any release policy. Previous 0070 compatibility run 46189261407 passed, but is not evidence for 0081.

## Independent release decision

Review the exact source and artifact, migration SQL (especially financial and shared stock constraints), compatibility/rollback results, fresh local restore evidence and offsite recovery, actual unresolved financial/sync state, event acknowledgement, runtime inventory and storage. The existing installed policy only admits 0064; neither exact 0081 nor a maintenance branch is eligible. Do not change root tools, bypass signature/identity/backup checks, relabel a nondeployable proof, or modify live data. Independent approval of an exact release policy and exact operator-approved activation is required. Bot review was skipped and is not independent approval.

The maintenance candidate is the smaller browser-print correction. A reviewed maintenance release path would require a legitimate deployable attested artifact, explicit candidate/previous identity binding, strict unchanged migration checks and no migration execution, preserved backup/rollback/finance checks, and an exact approval. No such path has been installed or authorized. Do not use a legacy VPS build to evade the policy.

Acceptance remains open until the live quotation and proforma show the actual uploaded business logo and printed PDFs are checked. Do not insert an arbitrary logo into a tenant profile.
