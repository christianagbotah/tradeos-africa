# Exact integrated candidate — review only

Source: `248da35b84beac2c856265ca9c22a6d993b16fa2`
Tree: `174a3941d92c15dd2a2e3a3e4a6fb5c4b274795d`

The proposal contains 96 SQL files through 0097 (0083 reserved). All 82 earlier files match the previous exact review inventory byte-for-byte. From deployed schema 0060, 36 migrations remain. This is a source inventory, not a signed release, not production acceptance and not permission to apply migrations.

## Required evidence before cutover

- Exact candidate CI, browser acceptance, native checks, signed artifact provenance, and isolated upgrade with unchanged existing records. Any source change requires a new exact review.
- Independent review of each pending migration and the integrated candidate. No self approval. Installed admission remains fail-closed.
- Fresh read-only database ledger and finance snapshot, no unresolved external payments/refunds, and durable internal outbox reconciliation; no manual acknowledgement of unpublished events.
- Fresh verified backup and isolated restore evidence, independently verified offsite recovery, maintenance fencing and rollback plan. Same-host copies are not offsite recovery.
- Real authenticated business and platform-admin UAT, native device acceptance and merchant provider evidence. Do not enable live electronic collections on synthetic proof or ambiguous provider cancellation.
- Approved root coordinator and signed controlled cutover. Retain active and one verified rollback release.

Cash advances and refunds, reservations, commissions, tips, container custody and handovers are proposed features; electronic advances/refunds and native tab selection remain incomplete. Direct checkout CI and responsive browser acceptance passed on the parent runtime source fdc3a1bf. The security-patched source requires fresh integrated qualification.

This review module must never be imported as an authorization path. No migration execution, production access or gate modification is part of this proposal.

## Dependency security checkpoint

The production dependency audit of the parent runtime reported 34 findings: 1 high, 25 moderate and 8 low. The patched lockfile (SHA-256 e30dbca6af7d3a90ec6e22222c8b8ef7cbca824c5e1a2b5f0a7c57d17ad4e2be) reports zero in every severity category using pnpm 10.17.1. The actual committed five dependency files match the registry-resolved lock-only update. No migration changed. Upgrades include Next 16.4.5, Fastify 5.12.6, Nodemailer 10.1.4, cross-spawn 7.1.1, node-forge 1.4.4, fast-uri 3.1.9/4.2.3 and terser 5.51.3. Scoped minimatch 11.0.10 override for Expo fingerprint crosses a major boundary; verify Android/iOS packaging and fingerprint compatibility before distributing. The existing Expo react-dom/react peer mismatch remains a warning, not a resolved compatibility issue. Audit results are a registry snapshot, not proof of absence of exploitable application defects.
