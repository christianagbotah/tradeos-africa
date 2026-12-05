# Exact consolidated candidate compatibility review

Candidate `04267cfb3802d2c2367d7f1c440013193d9ddbc6` has the identical 82 migration Git blob inventory as earlier candidate `487ac79196993e27c80a2050a6ec95957b080cf8`. The expanded isolated PostgreSQL 18 rehearsal runs the real migration runner at seven committed prefixes (60, 64, 70, 75, 78, 81, 82), executes the previous API commerce tests at every listed prefix, checks migration-ledger immutability and runs the full previous API suite and original locked build on 82. This covers additional intermediate migration interruption boundaries, not all possible failure states. The workflow is review-only, uses synthetic GitHub-hosted data, and grants no deployment authorization. No VPS build, live database mutation or external provider call.

## Updated review target

The new candidate `89d81890afed9a12fdbcb9dd4c280a4d85835260` preserves all 82 migration blob identities. The earlier result applies only to its original source revision. The refreshed workflow must pass before this candidate receives compatibility-review evidence. This review grants no activation authorization.

## Current review target

Candidate `5ccba53a65e3584f4184bf442e82a0cb6d736d3a` retains identical migration and dependency lockfile identities. Previous rehearsal passed for `89d81890afed9a12fdbcb9dd4c280a4d85835260` only; refreshed execution remains required. No activation authorization.

## Consolidated SME candidate — historical-event qualification

The exact source target is now 210c33d8f5f90f4bcff4a96e67fc7c9f579c8473. All 82 migration blobs remain identical. The review-only upgrade fixture now represents five completed cash sales and one purchase receipt, with distinct synthetic sale/payment records and a checked cashbook balance. Two concurrent batches must acknowledge all six through the actual durable feed, leave no retries, preserve all baseline financial-table fingerprints and prove replay is empty. The production rows remain untouched; this is synthetic evidence only.
