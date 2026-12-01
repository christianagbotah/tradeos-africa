# Paystack and Flutterwave production adapter qualification

Scope: provider transport only. This change does not activate LIVE collection, modify the existing TEST-only database constraints, post payments or expose new routes. Merchant-owned keys stay in the existing encrypted vault.

Provider references:
- Paystack initialize and verify: https://paystack.com/docs/api/transaction/
- Paystack verification: https://paystack.com/docs/v2/payments/online/verify-payments
- Flutterwave Standard: https://developer.flutterwave.com/docs/collections-inflow/flutterwave-standard
- Flutterwave verify by reference: https://developer.flutterwave.com/api/transactions/verify-transaction-with-tx-ref
- Flutterwave independent verification: https://developer.flutterwave.com/docs/transaction-verification

Ghana first: GHS, mobile money and cards. Paystack requires actual customer email; amount is integer minor units. Flutterwave uses major amounts, and its hosted page takes customer contact and approval. No fake customer email, no card/PIN collection by TradeOS.

LIVE adapter consumers must explicitly bind environment; Paystack additionally requires the returned domain to be live. Flutterwave resolves the original immutable reference, then verifies the returned transaction ID, exact amount, currency and channel. Only trusted HTTPS checkout hosts are accepted. HTTP redirects are rejected. No callback or webhook alone counts as payment.

Remaining release gates: merchant beneficiary ownership and exact credential revision, disabled-by-default audited live activation; separate durable live attempt schema; atomic original sale/pending-payment linkage; independent settlement into correct merchant clearing account with idempotent receipt/cashbook and outbox; safe cancellation and uncertain outcomes; mobile/web/desktop provider selection and return flows; provider-specific refund reconciliation; isolated tests, signed release, real merchant UAT. Preserve sandbox no-money constraints and original Hubtel reconciliation. No test or real charges are initiated by this PR.

## Internal engine draft
The internal prepare/initialize/verify service binds one pending payment and reviewed clearing account. One durable initiation claim precedes the external request; timeout stays OUTCOME_UNKNOWN and cannot trigger a second POST. Existing reference verification uses original credential revision and throttles repeat checks. Verified amount, currency, channel, reference and transaction ID precede a single atomic payment/clearing receipt/outbox transaction. No new routes or generic sync mutations are wired by this change. Before enabling, complete real isolated integration tests, legacy/test/hosted cross-provider exclusion, pending-sale cancellation/stock restoration, provider refund segregation, admin admission workflow, and client handoff/recovery. No production flags or credentials are changed.
