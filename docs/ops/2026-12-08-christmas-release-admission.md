# Christmas 0097 release admission review

The installed root admission and transaction coordinator currently accept the prior 64-file schema; the candidate contains 96 files. This branch adds a pure review assessment only. It neither changes the installed admission nor provides an install/activation command. It intentionally cannot authorize deployment, even with all synthetic evidence flags true.

## Exact release identity and sequencing

- Current qualified runtime is 61fea9c28ebc99e373705ad26985be91e24d7cb3 / tree 0a4ffd5c33f2d4f9196430d29abf105d59616fa8 (#494). Review #493 pins every SQL digest. #498 storefront acceptance and #499 previous-runtime compatibility are review-only additions.
- A GitHub merge may produce a different main SHA even when the runtime tree is identical. Never pass a branch SHA as current signed main. After independent approval, verify actual main source/tree and successful signed push build, re-pin the reviewed inventory to the final SHA, and independently review the exact changed root policy package. A different tree requires renewed applicable qualification.
- Any future policy upgrade must preserve installed provenance verification, exact manifest checks, root ownership, global/app locks, explicit operator SHA approval, quiescence, storage guard, backup freshness and independently verified offsite restoration, exact old/new ledger, rollback health checks and retention. Do not introduce an environment override, general row-count allowance or bypass for unsigned preview artifacts.
- The candidate has six unpublished internal events on the live baseline. Preserve them until the authorized internal consumer provides durable matching receipts. No manual publication flag, deletion or synthetic receipt. This review deliberately retains a reconciliation blocker; an eventual independently reviewed sequencing plan must account for the consumer schema not yet installed.
- The review does not authenticate claims or grant authority. Real provider and merchant/device evidence and actual independent approval are not replaced by passing CI. If evidence is absent, report HOLD. Keep existing runtime operational.
