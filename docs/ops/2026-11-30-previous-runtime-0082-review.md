# Review-only 0082 previous-source compatibility

The candidate source is pinned to a619185c6589ca52ebf7290cd0137f248146da57. Its first 81 migration blobs are identical to pinned main 322f1943a1a25b6f3a78a60011f4bf79d92f4cec; 0082 adds private commercial email evidence. The deployed prior source is 46ab0a6856a7214d90653a770705d8f6b5be23e7 (60 migrations).

0082 SHA-256: e4635624f87bca67f5e326feaeea080e6a36092db6b8e83e621344cab5d66370.

Hosted CI applies real immutable prefixes 60, 81 and 82 using the migration runner. It exercises the old commerce suite at each boundary and the full old API suite at 82, checking ledger counts and checksums. The test uses synthetic data, not a live snapshot or deployed executable. It does not certify outstanding commercial email jobs, old-runtime behavior on live data, restoration, or a signed deployable artifact. A candidate change requires fresh evidence.

No root admission policy, migration allowlist, activation script or VPS configuration is changed here. Existing 0081 review #317 is a separate candidate; do not merge its admission changes into 0082 without exact-source review and explicit operator authorization. Offsite restore, financial preflight and rollback remain release gates.
