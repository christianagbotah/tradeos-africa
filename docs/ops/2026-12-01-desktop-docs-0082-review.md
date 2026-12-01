# Integrated 0082 compatibility review (synthetic only)

This review repeats the earlier previous-source compatibility rehearsal with the consolidated desktop documents review candidate pinned exactly. The 82 SQL blobs match the earlier review candidate; the first 81 match the reference main source, and the first 60 match the previous deployed source.

Candidate: `c11504c705032883b96c0b31dfd75910e941dc11`
Migration 0082 SHA-256: `e4635624f87bca67f5e326feaeea080e6a36092db6b8e83e621344cab5d66370`

The workflow uses GitHub-hosted synthetic PostgreSQL and original previous-source tests without altering them. It does not use production records or credentials, install runtime helpers, activate a release, certify offsite recovery, or constitute independent approval. A later source revision requires a new exact-source review. Runtime artifact provenance and physical-device acceptance are separate.
