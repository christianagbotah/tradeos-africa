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

## Review-only offsite recovery workflow

The root evidence checker no longer trusts an offsite flag in the local restore
report. A distinct receipt must bind the exact latest batch, checksum manifest,
local restore report, all six retrieved files, configuration and exact Restic
snapshot ID. Local restore plus byte-identical independent remote retrieval
proves recoverability of these database archives, not a full VPS/media disaster
recovery or role-reconstitution drill.

An authorized operator must provision a dedicated **independent SFTP** Restic
repository and escrow its recovery password outside this VPS. No destination,
credentials, new service or expenditure is assumed. The root-only configuration
directory /etc/lightworld/tradeos-offsite (0700) requires five regular 0600 files:

- repository: sftp:approved-user@independent-host.example:/absolute/repository
- password: dedicated Restic repository password, also securely escrowed offsite
- ssh_key: dedicated restricted SSH private key
- known_hosts: independently verified remote SSH host key
- approval.json: scope tradeos-africa/staging, repositorySha256 (SHA-256 of the
  exact repository file bytes), independentHostConfirmed true, and
  recoveryKeyEscrowConfirmed true, supplied by the authorized operator only.

Do not create approval or escrow evidence without witnessing those facts. No
configuration means HOLD. The operator must verify the destination is genuinely
independent, approved for sensitive business data and has access controls and
retention. The helper neither initializes nor prunes repositories. SFTP is the
first supported backend; cloud-specific configuration requires separate review.

After exact-source review/installation, a fresh existing local backup can be
replicated using the installed root checker with explicit --replicate. This
uploads only the three verified database dumps, role globals, manifest and
restore report to the dedicated encrypted repository, then reads back all six
files from that exact snapshot with cache disabled and validates sizes/hashes.
The receipt is written atomically only after the round trip succeeds. The
normal no-argument checker is read-only. The cutover adapter repeats this
procedure after its maintenance backup, before migrations; any failure holds
the release and restores the prior application if already quiesced. No automatic
offsite timer, no live change and no approval to run the draft on a real target.

The replication helper now uses a shared 840-second monotonic transfer budget,
capped at 600 seconds for upload and 300 seconds per retrieval, below the
960-second adapter timeout. Expiration is fail-closed and cannot produce a new
receipt. Local filesystem verification and process termination still depend on
the operating system; this is not proof of a strict maximum maintenance window.
Hosted review CI runs backup evidence tests, including an isolated synthetic
local encrypted Restic round trip. This does not configure a real remote.

The hosted previous-runtime rehearsal additionally exercises the exact old API
customer credit, supplier purchase/credit, cashbook and sync integration suites
at committed prefixes 0060, 0064, 0070, 0075 and 0078, and verifies the ledger
fingerprint before/after each run. It then applies 0081 and runs the full old
API suite/build. This covers selected intermediate committed boundaries, not
every possible interrupted transaction or inconsistent migration-ledger state.
Hosted results must pass before this evidence can be used.
