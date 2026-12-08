# TradeOS offsite recovery — operator review proposal

The existing shared Lightworld restic workflow does not include TradeOS, and its remote configuration and independent recovery-key escrow are absent. This project-scoped tool is a read-only remote evidence verifier, not a transfer or deployment authorization. It never edits the existing root backup report.

## Operator prerequisites

1. Provision a genuinely independent SFTP backup server/repository with restricted TradeOS access, pinned SSH host key, and authenticated administrator access. Verify it is not an alias or second disk of the same VPS. The operator must independently approve the destination. Do not upload database records to a public repository.
2. Configure a separate root-only `/etc/lightworld/tradeos-offsite.json` with the single key `repository` (an SFTP restic repository URI such as `sftp:backup@storage.example.org:/backup/tradeos`). Place the encryption password in the fixed root-only `/etc/lightworld/tradeos-offsite-password`; escrow a recoverable copy outside the VPS. Store neither value in GitHub or chat.
3. Only after independently approving the destination and recovery escrow, store the SHA-256 of the exact repository URI followed by a newline in `/etc/lightworld/tradeos-offsite-approved-repository.sha256`; store `INDEPENDENT_RECOVERY_KEY_ESCROW_VERIFIED` followed by a newline in the fixed escrow marker. All four files must be root-owned, regular, private and not symlinks. An operator must initialize the dedicated encrypted restic repository.
4. Run the existing root backup service when capacity policy permits. The fresh local isolated restore evidence must pass first.
5. Using the approved remote credentials, explicitly back up ONLY the verified timestamp directory under `/home/lightworld/backups/tradeos-staging-databases/`, not its parent or other projects. Record the exact full snapshot ID. This proposed verifier does not perform that transfer.
6. Run the reviewed verifier as root: `python3 ops/release/verify-tradeos-remote-backup.py audit`, then `python3 ops/release/verify-tradeos-remote-backup.py verify --snapshot FULL_SNAPSHOT_ID`. The latter streams all four database/roles archives and both metadata files from the exact remote snapshot, verifies byte counts and SHA-256 against the tested local batch, and fails on mismatch. No extra copy on the shared disk.
7. Independently restore using the escrowed key on a different authorized host and confirm application/database integrity. Preserve signed evidence and seek review of the installed release gate. A successful byte readback alone must not change `offsiteVerified` or authorize cutover.

The current review-only tool supports SFTP restic; other backends require separate reviewed configuration. It does not automate secret provisioning, retention/pruning, remote upload, release signing, or modification of production gates. Existing local backups and active/rollback releases remain protected.
