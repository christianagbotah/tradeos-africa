# TradeOS Africa — execution backlog

Updated 2026-11-28. This is a public, source-level tracker; keep credentials, customer data and operational evidence in authorized private systems. Checkboxes are acceptance gates, not estimates. A merged change is not a deployed or UAT-certified feature.

## Execution rules
- [ ] For each vertical slice: reconcile requirements; implement schema/API/roles and clients; add synthetic regression tests; review diff; run CI and migration rehearsal; merge; build signed, checksum-verified runtime; promote only through release gates; verify authenticated staging and record evidence.
- [ ] Keep main and runtime revisions distinct; no compilation or duplicate source workspaces on deployment hosts. Never bypass financial reconciliation, backup, or rollback gates.
- [ ] Maintain this checkpoint and linked issues; continue with the next unblocked slice.

## P0 — financial integrity and offline operation (#109, #218, #134)
- [x] Prevent unsafe failed financial queue retries (#302).
- [x] Make new sale posting and sync acknowledgement atomic, with cross-device collision and failure regression coverage (#301).
- [x] Bind web refresh/retry to original workspace, device and staff (#304).
- [x] Expose pending/rejected queue state and safe review guidance across merchant interfaces (#303).
- [x] Run combined-main CI and signed runtime candidate build for #301/#303/#304 (60815bdf; CI 46138381658, signed candidate 46138381650, runtime pilot 46138411594 all successful). Deployment/UAT remain separate gates.
- [x] Merge atomic new return/refund posting and acknowledgement with malformed-input and replay regression coverage (#306).
- [x] Merge atomic exchange (#308) and purchase receipts/customer/supplier credit payments (#310 integrated through #308); combined PR CI passed.
- [x] Merge atomic expense, cashbook adjustment and supplier return posting (#311); corrected CI passed.
- [ ] Integrate stock/treasury/operating intervals (#312); complete historical RECEIVED reconciliation and cross-client verification.
- [x] Merge transactional local consumer primitive (#307); existing internal business activity feed is a real durable destination, not a new external notification provider.
- [x] Merge retry-aware internal feed worker, bounded backoff, poison isolation and on-demand merchant status panel (#309); all PR checks passed.
- [x] Merge owner-only review/requeue API (#313); all PR checks passed.
- [ ] Integrate merchant review UI (#315), real activation and reconciliation (#218).
- [ ] Verify provider reservation expiry and reconciliation, webhook signature/replay checks, settlement consistency and payment exceptions (#134).
- [ ] Test offline restart, account/branch changes, duplicate IDs, disconnected cashiers, multi-device races and no cross-tenant exposure on web, Android, iOS and desktop.

## P0 — commerce and accounting
- [ ] Audit POS, Quick Serve, receipts, A5/thermal/PDF sharing, cash/MoMo/card/credit, price tiers, discounts, tax, customer statements.
- [ ] Verify inventory bulk/unit conversion, recipes/yields, valuation, shrinkage, stock transfers and branch-level reconciliation.
- [ ] Verify suppliers, purchasing/partial receipts, returns/refunds/exchanges, damaged items and full accounting reversals; approval and audit trails.
- [ ] Reconcile ledgers, shifts, cashbook, expense, revenue, COGS, profit, taxes, reports and exports against synthetic fixtures.
- [ ] Exercise SME modes: market food, salons/barbers, hardware/cement, bars and restaurant KDS (#226); #318 adds a real synthetic food-vendor cash/stock ledger rehearsal.

## P1 — merchant interfaces and clients
- [ ] Review and integrate responsive redesign (#285, #282, #283 and #276–281); resolve conflicts with current synchronization changes; fresh CI and real device UAT.
- [ ] Test forms, one-row filters, loading/empty/error states, keyboard accessibility, currency formatting, CRUD refresh and clear compact native navigation.
- [ ] Validate mobile and desktop offline storage, secure session lifecycle, camera/scanner/printer/cash drawer, receipt PDF sharing and device trust.
- [ ] Produce and verify signed Android/iOS and Windows/macOS distribution packages, installation/update/rollback, and physical-device tests.

## P1 — empowerment programmes (stacked #293–298)
- [x] Review/integrate programme tenancy, beneficiary self-consent/withdrawal, roles, cohorts, enrolment/capacity and audit (#293; integrated through #305).
- [x] Apprenticeship pathways, mentor placement, progress and completion (#294; integrated through #305).
- [x] Startup equipment register, approval, allocation, handover and lifecycle reconciliation (#295; integrated through #305).
- [x] Financial literacy content, private assessments and progress (#296; integrated through #305).
- [x] Participant-owned business onboarding/linking and privacy-limited activation reporting (#297; integrated through #305).
- [x] Aggregate outcomes with small-cell suppression, role controls and withdrawal handling (#298; integrated through #305).
- [x] Consolidate stacked programme branches, consent and synthetic isolation checks through #305; combined-main CI and signed runtime build passed.
- [ ] Integrate aggregate privacy correction (#316); obtain separate migration admission and real provisioning/activation approval; complete authenticated staging UAT.
- [ ] Verify native/desktop parity, accessibility, data retention/export, consent revocation, provisioning controls and no unauthorized merchant data access before real activation.

## P1 — SaaS, integrations, AI and administration
- [ ] Tenant/branch onboarding, staff roles/least privilege, profile, password reset, subscription billing and entitlements; admin audit and lifecycle.
- [ ] Provider-neutral payment/SMS/email configuration, encrypted credential handling, verified sender, sandbox connections and webhook reconciliation; Hubtel, Paystack, Flutterwave where supported (#136, #143).
- [ ] Supplier document delivery with private attachments and consent, queue retries and audit (#145, #143).
- [ ] Tenant-facing AI intelligence, daily briefings, explicit authorization of automation and usage/cost boundaries (#108, #92).
- [ ] Validate security, dependency scanning, accessibility, data export/retention, monitoring and recovery.

## P1 — Local consumer marketplace, service discovery and delivery (LCM)
- [ ] LCM-01: opt-in public branch storefront, catalog/price/availability projection, approval and privacy tests; reuse merchant inventory, POS and accounts.
- [ ] LCM-02: permission-based nearby search, manual location fallback, categories/aliases, service coverage and mobile map/list UI.
- [ ] LCM-03: one-merchant cart, quotes/reservations, pickup and order lifecycle, merchant alerts and fulfillment, offline-safe drafts.
- [ ] LCM-04: service menus, vehicle/size pricing, appointments, custom quote and completion flows.
- [ ] LCM-05: local zone/road-distance delivery estimates, vendor/approved rider dispatch, proof of delivery, COD reconciliation and privacy-limited active-job tracking.
- [ ] LCM-06 (P0 activation gate): provider-approved direct/split merchant settlement, transparent commission, refund/reversal, immutable accounting and reconciliation; no internal wallet or unapproved custody. Keep payment/dispatch flags disabled until verified.
- [ ] LCM-07: trust, approval, reports, support, abuse controls and admin rate/fee policy.
- [ ] LCM-08: favorites, reorder, opt-in alerts, local-language search and quotes; no duplicate event/social platform.
- [ ] LCM-09: consumer mobile/web, merchant web/native/desktop and rider native acceptance; phased locality pilot, CI, migration admission and signed runtime verification.
- Detailed LCM task IDs, dependencies and acceptance criteria are maintained in the private planning repository. Existing P0 financial and release gates remain mandatory.

## P0 — release certification (#109, #204)
- [ ] Review signed artifact provenance/checksums, migration upgrade/rollback rehearsal, backup restoration and health checks.
- [ ] Resolve financial promotion gate through verified dispatch and reconciliation; never mark outbox events delivered without consumer acknowledgement.
- [ ] Promote approved runtime only; compare active revision, health, authenticated role and end-to-end UAT against intended release.
- [ ] Pilot with synthetic data and consenting test businesses in representative modes; track defects; sign off release evidence.

## Persistent checkpoint — 2026-11-28
Merged #301 (424a1d3), #304 (4efdabee), #303 (b201b6fe), after passing domain, desktop-native, visual QA and runtime artifact pilot checks on their PR revisions. Combined-main checks and deployment remain unverified. Third-party automated review was skipped by its provider; source diff review and CI are not a replacement for independent release sign-off.

Next: verify combined-main workflows; review stacked programme integration against current main and consent/provisioning requirements; continue outbox consumer/acknowledgement implementation (#218) and remaining financial mutation safety. Do not promote while reconciliation gates fail. Preserve unresolved work; no destructive cleanup without proving recoverability and inactivity.

### Checkpoint — 2026-11-28, second development pass
- #305 consolidated programme stack passed domain, native, visual, runtime and migration checks at dbc49a3f. Expanded consent/withdrawal disclosure in f005d767; fresh checks required; no real programme provisioning or activation.
- #306 implements atomic new return/refund acknowledgement, shared cross-device alias collision guard and malformed payload validation with synthetic database regression coverage (5efdcb80). Draft pending fresh CI.
- #307 introduces an explicit business-scoped transactional local outbox delivery primitive, with row locking and synthetic durable destination tests (5ec2f02f). Draft pending CI. No production consumer or automatic scheduling; do not mark events delivered until genuine destination contract and verified acknowledgement are implemented.
- #285 refreshed merchant native/shared UI integration against current financial safety changes (5714084c); fresh checks and physical device acceptance remain required.
- Rechecked staging availability and financial outbox readiness using a read-only aggregate query: gate remains blocked. No production data changed; detailed operational counts are not stored in this public tracker.

Next: finish fresh CI and review of #305–307/#285; define actual registered outbox consumers and implement durable backoff, poison review, operator metrics and acknowledgement-loss coverage; continue atomic exchange/purchase/credit posting. Keep the financial gate enforced and verify exact-main runtime candidate after integration.

### Checkpoint — 2026-11-28, third development pass
- Merged #306 (efdc4289), #307 (e86d6274), #305 (5a63983e) after passing PR CI. Closed superseded #293–298 without deleting source branches.
- Combined main 5a63983e: domain/native CI 46158783311, signed runtime candidate 46158783316, artifact pilot 46158783300 all succeeded.
- #308: exchange posting, linked components and sync acknowledgement transaction; cross-device/replay regression tests. #310: stacked purchase receipts and customer/supplier credit payment atomic acknowledgement and historical recovery guard. Both have signed artifact smoke checks passing; finish all CI before merging.
- #309: extend the existing internal activity-feed consumer with persisted retries, bounded backoff, poison isolation, migration 0070 and scoped status on the merchant dashboard. Artifact and upgrade rehearsal checks passed; remaining CI and operator review/requeue acceptance outstanding. Worker remains disabled until controlled activation.
- #285: automated checks including Android passed, physical-device acceptance still outstanding. Keep draft per its acceptance gate.
- Read-only signed intake verified provenance and checksums, but rejected the candidate under the installed exact migration-admission policy. Schema expansion beyond the approved migration set requires separate reviewed release-control changes; never bypass. Fresh local backup and independent restore checks succeeded; offsite recovery remains unverified. No production migration, event delivery or runtime promotion performed.
- Hubtel cancellation preflight and scheduler exist; provider-guaranteed irreversible cancellation/expiry evidence and audited stock reversal remain required before enabling automated cancellation. Do not infer finality from elapsed time or UNPAID responses.
- Independent third-party automated review was unavailable; its skipped check is not a substantive review.

Next: finish CI for #308–310, integrate in dependency order, preserve exact-main artifact identity, continue remaining cashbook/inventory/financial mutation safety, provider finality, operator review/requeue, native UAT and reviewed migration admission. Keep deployment gates enforced. No acceptance box is closed solely on the basis of a source commit.

### Checkpoint — 2026-11-28, fourth development pass
- #310 merged into #308 at 00d53f47; fresh combined PR domain/native/visual/runtime tests passed. #308 merged into main at b3cfe626; #309 corrected activity-panel load and all PR checks passed, merged at 1bb96702.
- #311 initial API suite: 590 tests passed, one invalid-branch response regression. Fixed receipt-claim rejection behavior at 23ecff99 while retaining rollback/retry for unexpected posting failures. Retargeted to main, full CI running.
- #312 (c5ead480) extends atomic posting/receipt transaction to stock adjustments, money transfers/reconciliation and day/shift operations, with synthetic fault injection. Stacked on #311; artifact smoke passed, remaining CI pending.
- #313 (d81bec66) implements owner-only reviewed bounded requeue API, locks event and ownership, preserves prior attempts in audit, tests authorization/concurrent retry/real destination delivery. Build smoke passed; full CI pending. No production worker activation.
- #314 (82873f07) prepares an exact-checksum 0070 migration admission review checker and negative tests. The active installed approval policy remains deliberately unchanged. Independent review and coordinated root upgrade still required.
- Signed runtime build 46165178622 for 1bb96702 succeeded; installed read-only intake verified attestation/checksum and extracted runtime, held on migration admission and backup freshness. Offsite recovery remains unverified. No live migration, event posting, or runtime promotion performed.
- No external paid review service activated. Source diffs and CI are not independent sign-off.

Next: finish #311–314 CI, integrate dependency stack and final exact-main candidate; complete owner review UI and scoped staging reconciliation; obtain separately reviewed root migration admission and backup/offsite evidence, then controlled release. Native physical-device acceptance, provider cancellation finality and remaining commerce/SME UAT stay open.

### Checkpoint — 2026-11-28, fifth development pass
- #311 all current-head domain/native/visual/artifact checks passed (older duplicate runs cancelled); merged 7a8ba00d. #314 review-only migration proposal all checks passed; merged 2a966cc5; default admission policy unchanged.
- #312 corrected legacy test to require exact shift-opening replay and explicitly reject changed payload; domain/native/build passed at a8778f68. Merged current main into feature branch 4ca9c3fd for full combined visual and domain QA; keep pending until exact-head CI.
- #313 fixed PostgreSQL audit UUID/text type inference at f6924302; domain/native/visual/artifact passed; merged b08fee68. No worker activation.
- #315 (165bd254) implements scoped owner review and explicit reason/confirmation UI, exhausted-cycle blocking and synthetic browser tests; retargeted to main after #313 merge. Fresh CI required.
- #316 (a3e5b638) fixes programme business activation zero/all-linked privacy, complementary-cell suppression, unsupported filters and authenticated 0/10, 5/10, 10/10 regression. Build passed; remaining tests pending.
- #317 (d5ed3c15) draft candidate for 0070 cutover: exact reviewed policy, target count bound across fresh backup, preflight, recheck and schema verification, legacy default gate unchanged, reviewed root intake/activation installation remains mandatory. Do not merge/install without separate independent review.
- #318 (16b25ae4) real synthetic food-vendor checkout/stock/cash ledger integration: 22 walk-in baskets, seller price points, tracked fish and eggs, replay, COGS, insufficient stock. No assertion of untracked food ingredient costs or physical-device acceptance. CI pending.
- Main 7a8ba00d signed artifact 46166895277 and runtime pilot 46166895169 passed. Fresh root local backup verified three isolated restores; installed signed intake reverified attestation/checksums and held on migration admission. Offsite evidence remains unavailable due to shared backup preflight dependency; coordinate separately, do not alter other projects from TradeOS. No live database, worker or runtime activation.
- Independent paid review remains unavailable; no new service activated.

Next: verify #312/#315/#316/#318 current-head CI and integrate; #317 independent review, root intake upgrade and expanded-schema rollback rehearsal; final signed exact-main artifact, offsite recovery, controlled migration and deployment. Continue SME hardware conversions, recipes, deposits/reservations and device UAT; provider finality remains open.

### 2026-11-28 — Local commerce implementation checkpoint (LCM-01/02/05/06)
- Existing business OS: PRs #312 (stock/treasury/shifts), #315 (owner event review/retry), #316 (programme privacy), #318 (22-customer real API food-vendor sales/stock/cash/COGS regression) merged after green CI. Main signed artifact for 28d4fe7980e4508baf8911229417114796cb6e07 succeeded (46171057854); deployment remains subject to the existing release admission and offsite recovery gates.
- LCM-01: #319 (cdc8ee6fc7ebd748866881b04b02037a131136bd) implements opt-in branch storefront, owner-only draft/submission/pause, versioned platform-admin approval, audit events and public projection of explicitly selected, current sellable units. Domain, native/desktop, build, existing visual QA and migration rehearsal green. No real stock promise, orders, or payment activation.
- #320 responsive public /near-me, owner storefront editor, admin review queue; corrected standalone admin package boundary and mobile More route. #321 guest native community/category browsing and published price detail, no merchant login required; credential-isolated public client. Latest stack checks pending.
- LCM-02: #322 (cc32462cc5a49dd6f79eed433c252f9ee61de047) opt-in coarse public commercial pickup point, explicit browser GPS permission, bounded radius and approximate straight-line distance, manual fallback, approved product-name search, no persisted consumer coordinates, tenant-composite database foreign keys and hosted synthetic GPS browser tests at 390/1280px. Final combined checks pending. Native GPS integration/device tests still needed.
- LCM-05/06: independent #323 (9b6872ce18e73d08cf71227c7ff5ff146e7622c7) pure delivery tariff and settlement allocation arithmetic, fixed zone or verified road route, vehicle capacity, integer minor units, commission/discount and fee bearer, balanced merchant/rider/platform/provider allocations; build passes, final domain/visual/native checks pending. No actual provider settlement or live rate card.
- Keep marketplace stack isolated from current release admission inventory (0071/0072 require separate schema approval). Feature disabled by default. Do not activate public commerce, capture payments, dispatch riders or invent route distances. Next: verify current heads and consolidate passing stack, complete consumer cart/order lifecycle and availability/reservations, merchant order inbox, bookings/quotes, delivery tariffs and rider dispatch; validate provider capabilities, privacy/security and settlement reconciliation. Existing approved 0070 release and recovery evidence gates remain separate. No new launch claim or production schema changes.

### 2026-11-28 — LCM-03 pickup request checkpoint
- #323 exact delivery tariff and marketplace allocation domain foundation passed domain, desktop/native, visual and artifact tests; merged to main at 7da85a8af45d72bfbb4338a1ccfb117a2f004373. No live tariff/settlement activation.
- #322 consolidated storefront, consumer web/native discovery and consented radius/product discovery stack retargeted to main at 75713895d8fc096bf1a29ea7a2c17e1845001a8f. All five CI checks green, including actual browser GPS and privacy checks and 60->72 migration rehearsal. Keep draft separate from existing launch until 0071/0072 schema admission is reviewed.
- #324 pickup request API at 2a2774ef803b9a1d899e8dea016fda82e4f5d211 adds 0073 scoped request/line/event tables; owner branch inbox, authenticated buyer with no business membership, server-derived current approved product prices, exact idempotent submission, quantity and daily limits, 24-hour expiry, revision-checked acknowledgement/decline/cancellation. Not a sale, confirmed price, inventory reservation or payment. Source-light build, native/desktop and 60->73 migration rehearsal passed; domain final verification pending at this checkpoint.
- #325 web consumer cart, separate memory-only customer session, pickup capability gate, request history and cancel, explicit branch-owner inbox decision confirmation, synthetic browser flow added at f7315ca4d86ae0e6c466d5ef6e3296daff4e2b15. Artifact build passed; domain/native and dedicated visual QA run 46175178986 pending. Native pickup ordering and merchant inbox parity still outstanding; native browse remains in #322.
- Exact signed main artifact 46174783082 verified attestation/checksums by installed root intake; preflight remains HOLD for installed migration admission, outbox review and backup/offsite recovery evidence. No live database, process, worker, payment or runtime changed. Existing 0070 cutover candidate #317 still requires independent review and authorized installation; do not admit marketplace schema as part of it.
- Next: inspect final #324/#325 domain/browser failures if any, correct and reverify, implement native pickup cart/inbox parity, then genuine stock-reservation lifecycle and expiry/fulfillment, merchant notification, service booking and verified delivery/payment allocation. Maintain separation from live financial posting until authoritative reconciliation and independent migration admission.

### 2026-11-28 — LCM-03 tracked inventory reservation, native ordering and alerts
- #322 consolidated storefront/discovery candidate 75713895 passed domain, desktop/native, signed runtime pilot, database upgrade rehearsal and browser GPS QA. #324 (2a2774ef) passed domain, native/desktop, artifact and 60->73 migration rehearsal. #325 (f7315ca4) passed domain, desktop/native, artifact and dedicated browser QA 46175178986 at 390/1280px; customer cart, request, merchant acknowledgement and cancellation verified in isolated CI. Keep schema-bearing stack separate from the 0070 launch candidate pending reviewed migration admission.
- #326 (d71b1510) adds migration 0074 and owner-confirmed 30-minute tracked product holds. Uses deterministic catalog locks, unit conversion, numeric stock quantities, POS availability guard and AVAILABLE negative journal guard; expiry/cancellation/decline release without changing ledger stock or value. Untracked or recipe-backed products require manual availability review. Real integration test exercises competing reservations, stock deductions, replay, expiry, sale/COGS/payment totals and stock-basis guard. Upgrade 60->74, source-light build and desktop/native passed; full domain Test step passed in 46177852814 (final build step pending).
- #327 (b646d2eb) adds native customer cart/history/cancel and owner branch inbox with acknowledgement/decline/hold confirmation, existing secure account sign-in and identity-pinned operations. Native tests cover session switching and no cross-account retry; current CI 46178027122 pending. No physical-device acceptance or native GPS permission claim.
- #328 (18ed59e3) adds transactional marketplace outbox events with revision only, owner-branch pending summary, foreground web/native dashboard alert and browser request->alert->hold->cancel flow. Artifact passed; domain/native 46178176877 and visual 46178182976 pending. External push, SMS and WhatsApp not enabled.
- #329 (66a89988, corrected from f482758e) distinguishes physical stock, temporary pickup holds and sellable availability in inventory APIs/web/native views; POS attendant gets sellable stock without cost exposure; preserves physical count/valuation. Real inventory API assertions; initial typecheck 46178382393 caught adjustment-target type mismatch; corrected target and sheet at 66a89988, exact-head CI pending.
- Existing main CI and signed release at b828da2 passed; production runtime unchanged. Release admission (0070 independent review, root gate, offsite evidence, event reconciliation) remains separate from marketplace migration candidates 0071-0074. No production schema, payment or worker activation. No additional paid service.
- Next execution: complete exact-head checks, diagnose/fix failures, consolidate passing marketplace stack after schema admission review. Implement atomic hold-to-sale pickup completion (no release-then-sale race), complete recipe/capacity reservation, native GPS and physical-device tests, service appointment scheduling, delivery dispatch, provider-approved payment/refund settlement and notifications. Never claim acknowledged request or temporary stock hold is paid, collected or fulfilled.

### 2026-11-28 — Mandatory stock validation before customer submission
- User explicitly requires zero-stock ordering blocked, quantity clamped to current availability with visible warning, authoritative final submission check, revised quantity/total and explicit reconfirmation after stale stock, no charge for unavailable goods. Never accept a paid quantity exceeding verified stock.
- #326, #327, #328 and #329 passed their exact-head domain/native and respective artifact/migration checks. Prior #328 standalone visual QA 46178182976 failed five dashboard networkidle waits; pickup flow itself was not among the reported failures. Dashboard navigation now uses DOM readiness in the strict-stock candidate and is being reverified.
- #330 (04809e8294e4de48d456ed715901d2914a631793) adds migration 0075 and reserves eligible tracked stock atomically on successful customer request, BEFORE merchant acknowledgement. Uses sorted scoped catalog locks shared with POS; accounts for all existing active holds and cumulative shared base-stock consumption across packaging units. Public orderable quantity capped at 99 per sale unit per request, zero/unverified blocked, and stale or oversize order returns structured 409 corrections without creating an order, posting accounting or requesting payment. Successful request holds stock for up to 30 minutes (pilot default); expiry/cancellation/decline release it. Web/native clamp quantities, recalculate subtotal, remove unavailable lines, refresh stock after submit/cancel/rejection, require customer resubmission, and keep uncertain network retry on original idempotency key. Acknowledgement cannot revive expired holds.
- API regression covers two concurrent customers, 2->1 after walk-in sale, 1->0 sold out, unverified recipe/untracked food, shared pack/base units, cancellation, expiry, zero phantom requests, real POS accounting. Browser regression at mobile/desktop widths tests over-limit clamping, rival reservation reducing stock to one, rejected stale request, updated subtotal, successful explicit resubmission, sold-out disabled button, owner inbox and cancellation. Prior 60->75 rehearsal and TypeScript check passed before final refinements; latest exact-head runs: CI 46180945808, artifact 46180945809, migration 46180945867, visual 46180952987. Exact-head 04809e82 migration 46180945867 and source-light build/checksum/standalone smoke 46180945809 passed; CI typecheck passed. Full domain/native and visual 46180952987 pending at checkpoint. Superseded visual run cancelled to avoid testing obsolete source. Public runtime HTTP 200 verified; no deployment. Atomic hold-to-sale implementation remains pending, not committed in this session.
- Strict tracked-product ordering only; recipe-based and untracked food need a separately verified shared ingredient/portion capacity reservation model. Do not enable payments until final live hold verification and atomic hold-to-sale/payment integration are complete. Keep marketplace schema 0071–0075 separate from reviewed existing 0070 admission. No live activation, no extra paid service.

### 2026-11-28 — Quotation/proforma post-save reveal and company branding
- User requested automatic scroll from the bottom of the long creation form to the exact newly created document (desktop and mobile), three short green success pulses, and company logo at the top-right of the proforma invoice.
- #331 (f3cd1b3c26ca9ed7c2945ad7268285708692ebde) implements confirmed-ID focus/scroll across the two-column and single-column web layouts, three gentle 700ms success cycles, finite badge/outline and reduced-motion fallback. Existing modal feedback/backdrop remains; the reveal waits for dismissal so the pulse is visible. Native document detail scrolls to measured selected card, respects the action dialog and reduced-motion preferences, and shows a success badge. The same reveal is also applied after saving edits.
- The detail API resolves only the selected business's active, matching managed company logo. The web detail/print header uses responsive top-right containment and native detail displays the verified managed logo. Commercial PDF server embeds that same company-owned logo on A5/80mm/58mm, normalizing PNG/JPEG/WebP with the existing locked Sharp version and bounded image decoding; no remote logo URL fetching. No database migration. If no valid managed logo is available, retain a clean text header. Re-upload legacy externally linked logos in Business Settings for document use.
- Real API regression checks PNG/JPEG/WebP embedding on each paper size and rejects cross-business logo references. Browser QA uploads a synthetic logo, checks top-right position and embedded images in downloaded PDFs, verifies the record focus/scroll and three pulses after the feedback dialog closes at mobile and desktop sizes. Initial PDFKit typing issue corrected (default top alignment). Latest exact-head CI 46182238721, runtime artifact 46182238773 and visual QA 46182238713 in progress; not yet merged or deployed. Existing site HTTP 200 verified. Existing schema admission/recovery gates are not bypassed.
- Marketplace #330 prior exact head 04809e82 passed domain/native/build/0075 migration; dedicated browser QA reported only two outdated storefront-text assertions (pickup competition scenario not among reported failures). Corrected assertions in c4a5ab85; rerun 46182086914. Keep marketplace migration stack separate.

### 2026-11-28 — Verification checkpoint: document reveal and strict stock
- #330 exact head c4a5ab854a4d3f6a69d9e6a1572aed2c313de565: domain/native CI 46182080694, runtime artifact 46182080626, migration rehearsal 46182080634 and corrected browser regression 46182086914 all passed. Keep separately staged; no collection or production activation.
- #331 exact head f3cd1b3c26ca9ed7c2945ad7268285708692ebde: runtime artifact 46182238773 and native desktop job 141094207893 passed. Domain job 141094207830 completed Typecheck and Test successfully; final Build and browser verification pending at this checkpoint. Previous logo-enabled browser run 46182046681 passed, with actual PDF download/file-only share verified at 390px (proforma) and 1280px (quotation). Latest visual run 46182238713 additionally verifies reveal after modal closes. No deployment.
- #332 (7da89bdbbe8d606b4a20745d2e0d894b54c2d99a) fixes storefront moderation decision coercion: only exact APPROVED/REJECTED strings are accepted; array/object/null/boolean/numeric decisions rejected without changing pending state or audit. Domain/native 46182824480 and artifact 46182824505 launched.
- Rechecked shared release/recovery gate: current recovery prerequisite remains unsatisfied; no bypass, no schema change or live service restart. Proceed with exact-head verified #331 integration when remaining CI/visual checks pass; then signed main artifact and admitted controlled release only.

### 2026-11-28 — Demo dataset and delivery roster QA checkpoint
- #331 is merged. Latest observed main ea19b47cf2e2e07c9e289f7c22dd3392d67c786f passed CI 46183054274, signed runtime candidate 46183054258, source-light pilot 46183054308 and Android preview 46183054257. This is build evidence, not live deployment.
- #335 consolidated pickup candidate da4c0f52 passed domain, native/desktop, visual QA, upgrade rehearsal and source-light artifact. #339 collection integrity, #340 restart recovery and #341 verified shared ingredient capacity passed their listed domain/native/artifact and applicable migration checks; remain draft pending consolidated admission and integration. No live payment/dispatch.
- #342 e16ce2c1 isolated Ghana demo seed passed domain, native/desktop, artifact and dedicated seed workflow. Documented synthetic eight storefronts, 30 published units, six buyer logins, 24 merchant customer records, courier coordinator/four staff, and six pickup lifecycle examples. CI is disposable, not a live demo installation. Never expose passwords or seed shared production records.
- #343 at 32e91394 passed native/desktop, artifact and migration rehearsal but failed web navigation contract and browser strict selector (duplicate rider name in account shell and roster). Corrected expected navigation and added role assertions at 1a05b142; scoped owner roster-card and rider-self-heading browser assertions at 7701a1fe. Fresh exact-head CI/seed verification required; no tests disabled. Do not merge or claim readiness until green.
- Next: verify #343 corrected head, diagnose any remaining failures, consolidate demo/recipe/roster stack against current main, complete dispatch assignment/acceptance, proof of delivery and COD reconciliation, then provider-approved settlement and physical-device QA. Separate reviewed migration admission and backup/offsite/reconciliation gates still apply. No VPS runtime promotion or shared database seed performed in this pass.
