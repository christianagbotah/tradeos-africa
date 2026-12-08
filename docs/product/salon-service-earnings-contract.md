# Salon service earnings: proposed calculation contract

This review-only foundation deliberately does not write payroll, liabilities, cashbook, sales, inventory or payouts.

Proposed initial policy: owner-approved rate in basis points per attributed posted service sale line, based on retained net service revenue excluding tax and accepted returns. Tips and product sales remain outside this basis. Calculate using integer minor units; recalculate cumulative retained value after each accepted return so multiple small returns do not accumulate rounding errors. Display staff totals separately by currency. No default commission rate is implied. No estimate is a payable.

The next integration must verify a completed appointment, active tenant and branch, original posted SERVICE line and one current attribution per line, independently of the cashier identity. Use an append-only correction history, idempotent commands and server-owned return evidence, not client amounts. A paid commission needs a separate approved policy, actual collection evidence, reconciliation of credit and provider liabilities, append-only reversal and auditable settlement. Tips must be separately receipted and held for the designated worker, not silently treated as ordinary service revenue. No activation or migration authorization is provided by this work.

The user has not specified a remuneration policy; the net-service-revenue basis is a proposed calculation contract requiring review before financial posting.
