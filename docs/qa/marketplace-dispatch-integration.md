# Delivery dispatch — assignment policy and integration gates

The assignment domain is pure and independent of the marketplace schema stack. It cannot create a delivery, grant payment or location authority, or reinterpret an existing pickup request. The five-minute offer duration and one-active-job pilot limit are conservative proposed defaults, subject to operational acceptance.

## Assignment lifecycle

| State | Action | Actor | Result |
|---|---|---|---|
| READY | OFFER | scoped owner | OFFERED |
| OFFERED | ACCEPT | exact offered rider | ACCEPTED |
| OFFERED | DECLINE | exact offered rider | READY |
| OFFERED | WITHDRAW | scoped owner | READY |
| OFFERED | EXPIRE | trusted expiry process | READY |
| READY / OFFERED | CANCEL | scoped owner | CANCELLED |

An offer ends at the earlier of five minutes and the rider's verified availability expiry. Accept revalidates order revision, customer and merchant confirmation, stock/capacity, quote, rider eligibility, duty, capacity and coverage. An accepted assignment is not a pickup, delivery or proof of handover. Do not expire accepted assignments or permit cancellation of accepted work until a separately audited handover/reassignment/dispute policy exists.

## Required persistence/API integration (not implemented by this domain PR)

1. Create a distinct delivery request/order contract with explicit buyer consent, versioned accepted delivery charge and delivery fulfillment mode. Do not convert a pickup request or release a stock hold to simulate a delivery. Initially use a reviewed same-business/branch rider roster. Cross-business courier dispatch needs its own consent and authorization contract.
2. Add scoped delivery order/assignment/event relations. Enforce immutable tenant/order identity and unique current assignment per order; enforce a partial unique index on rider identity for OFFERED/ACCEPTED work (including across branches where the same staff account is registered). Lock order, actor membership, rider identity/roster and current assignment in deterministic order. Resolve concurrent offers under locks and constraints, not by a client availability flag. The current offer must be excluded from the rider's other-active-assignment check at acceptance.
3. Read database time under transaction; compute bounded offer expiry. Perform compare-and-swap revision and append audit event in the same transaction. Explicitly expire old offers before reassigning; never infer that an expired offer freed a rider until the transaction commits. Scope every query; reject unverified order evidence, stale revision and changed role. Idempotency requires a scoped command ID and canonical input hash; recover exact prior result, never execute a conflicting replay.
4. Add owner offer/withdraw and rider accept/decline APIs with authenticated, scoped reads and default-off flags. Do not accept actor, eligibility, stock, fee, route or trusted timestamps from client input. Internal expiry is not a public API. No address or live coordinates in assignment events or unaccepted rider projection.
5. Test database concurrency (one rider offered competing orders including different branches, accept vs expiry, owner withdrawal vs accept), membership revocation, branch isolation, rollback after audit failure, response-loss replay, offer expiry and stale order/quote. No financial ledger, POS posting or collection side effects in assignment API.
6. Add owner and rider web/native clients with explicit offer expiry, verified revisions, reload after ambiguous failure, no offline assignment replay, and accessible compact status views. Seed only isolated demo jobs. Test physical devices and migration rehearsal.
7. Separately implement consent-limited destination disclosure, pickup handover evidence, delivery proof, exception/reassignment flow and cash-on-delivery reconciliation. Provider-approved collection and settlement, verified route distance and privacy-limited live location stay disabled until their own acceptance.

No deployment or activation is authorized by this document; the existing migration admission, financial reconciliation and recovery gates remain in force.
