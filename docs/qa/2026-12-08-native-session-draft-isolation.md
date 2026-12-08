# Native authentication boundary and draft isolation

Follow-up to #505: a failed bootstrap previously removed the old identity but retained the unsubmitted cart and cached catalog. A subsequent login could no longer compare the prior identity. Clear the in-memory draft, tender intent, cached catalog and receipt notice on failed identity verification, new authentication, or non-ready bootstrap; retain an unchanged verified workspace's draft. Durable offline mutations and their queue are untouched. Warn when a failed bootstrap discards an unsubmitted cart and direct the operator to Sales/Sync before any replacement.

This separate candidate branch changes only native application state and tests; no database, payment authorization, lockfile or live deployment change. CI and actual device acceptance still required. Do not claim the frozen release includes this fix until integrated and requalified.
