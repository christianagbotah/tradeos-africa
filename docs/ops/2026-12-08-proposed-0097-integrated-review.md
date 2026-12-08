# Exact integrated candidate — review only

Source: `fdc3a1bf09b3efa9c57c532e598de1dda25490b5`  
Tree: `6a2091066716b8d28b93485ae0577fd413a16621`

The proposal contains 96 SQL files through 0097 (0083 reserved). All 82 earlier files match the previous exact review inventory byte-for-byte. From deployed schema 0060, 36 migrations remain. This is a source inventory, not a signed release, not production acceptance and not permission to apply migrations.

## Required evidence before cutover

- Exact candidate CI, browser acceptance, native checks, signed artifact provenance, and isolated upgrade with unchanged existing records. Any source change requires a new exact review.
- Independent review of each pending migration and the integrated candidate. No self approval. Installed admission remains fail-closed.
- Fresh read-only database ledger and finance snapshot, no unresolved external payments/refunds, and durable internal outbox reconciliation; no manual acknowledgement of unpublished events.
- Fresh verified backup and isolated restore evidence, independently verified offsite recovery, maintenance fencing and rollback plan. Same-host copies are not offsite recovery.
- Real authenticated business and platform-admin UAT, native device acceptance and merchant provider evidence. Do not enable live electronic collections on synthetic proof or ambiguous provider cancellation.
- Approved root coordinator and signed controlled cutover. Retain active and one verified rollback release.

Cash advances and refunds, reservations, commissions, tips, container custody and handovers are proposed features; electronic advances/refunds and native tab selection remain incomplete. Direct checkout qualification was still running when this inventory was recorded.

This review module must never be imported as an authorization path. No migration execution, production access or gate modification is part of this proposal.
