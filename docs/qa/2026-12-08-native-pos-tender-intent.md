# Native POS tender intent continuity

A selected bar tab used to be screen-local state, so leaving the POS screen could silently restore cash while keeping the same cart. This follow-up binds the selected tab to the application model and actor/workspace, rejects missing or stale intent in checkout and price review, preserves intent when connectivity changes, and clears it on explicit normal payment selection, empty cart, successful enqueue or actor/workspace replacement. Quick Serve requires confirmation before converting a tab cart to cash. Existing server-side tab authorization, pricing, idempotency and durable queue remain unchanged.

This is a separate post-qualification runtime fix: the earlier exact Christmas candidate is not modified. Requalify before adopting this branch. Two new model regression cases exercise navigation, offline transition, stale selection, explicit cash, actor change, empty cart and selected tab checkout. Physical-device acceptance remains required.
