# Ghana marketplace demo dataset (isolated QA only)

This repeatable seed is deliberately separate from the shared public demo login tenant and from every live business. All names, accounts and quantities are fictional. Localities and approximate map positions are illustrative, not registered business addresses. No real phone numbers, provider credentials, external messaging, mobile money or actual deliveries are used.

## Accounts and coverage

Every demo login uses the operator-supplied demo-only password and an address ending in `@marketplace-demo.test`. It is not a public production password.

| Account prefix | Fictional vendor / role | Locality |
|---|---|---|
| vendor.waakye | Demo Adom Waakye | Madina |
| vendor.gobe | Demo Nhyira Gobɛ & Beans | Adenta |
| vendor.groceries | Demo Fresh Basket Groceries | East Legon |
| vendor.hardware | Demo BuildRight Hardware | Ashaiman |
| vendor.electronics | Demo Volt & Connect | Osu |
| vendor.wash | Demo Sparkle Washing Bay | Spintex |
| vendor.laundry | Demo CleanFold Laundry | Dansoman |
| vendor.salon | Demo Crown Barber & Salon | Achimota |
| buyer.ama, buyer.kojo, buyer.esi, buyer.kwame, buyer.abena, buyer.yaw | Six independent customers | Greater Accra |
| courier.owner | Demo Accra Courier coordinator | Greater Accra |
| rider.kofi, rider.akua, rider.samuel, rider.yeboah | Four courier staff | Greater Accra |
| reviewer | Synthetic platform reviewer | Admin login only |

Eight approved storefronts, 30 published product/service units, six buyer logins and 24 merchant customer records. Ingredient-backed waakye sizes share actual rice/beans inventory. Sold-out oil, two egg trays reserved by another buyer, ordinary packaged products, vehicle-specific wash prices, laundry units and salon service prices. Six real API-created pickups cover requested, acknowledged, completed (two), declined and cancelled states; two collections exercise the existing POS and accounting transaction. Rider logins use the existing staff authorization model and now have branch-scoped delivery roster profiles with actual vehicle types, service areas and expiring duty status. Kofi and Akua start available, Samuel unavailable, and Yeboah off duty. Booking, dispatch, GPS tracking and delivery proof remain backlog tasks.

## Run

Use a **dedicated local PostgreSQL 18 instance**. Never point at a shared or real business server. Create an empty database named `tradeos_marketplace_demo` using your local development tooling. Do not delete an existing database to re-seed. If previous data is present, provision another disposable PostgreSQL instance with the same isolated database name.

From repository root, with Node 22 and corepack:

```bash
export DATABASE_URL=postgresql://tradeos:tradeos@127.0.0.1:5432/tradeos_marketplace_demo
export TRADEOS_DEMO_SEED_CONFIRM=ISOLATED_MARKETPLACE_DEMO
# Supply a unique demo-only password >=16 characters through your local secret mechanism.
# Export TRADEOS_DEMO_PASSWORD before invoking the seed. Never commit it.
pnpm --filter @tradeos/api... install --frozen-lockfile
pnpm --filter @tradeos/contracts build
pnpm --filter @tradeos/domain build
pnpm --filter @tradeos/api exec tsx src/scripts/apply-migrations.ts "$(realpath packages/db/migrations)"
pnpm --filter @tradeos/api exec tsx src/scripts/seed-marketplace-demo.ts
```

Optional `TRADEOS_DEMO_REPORT_PATH` writes a new non-secret JSON summary (refuses overwrite). The script refuses non-loopback targets, other database names, missing confirmation/password and a populated demo database. It creates no public production accounts and does not start the worker schedulers. If a partial run fails, preserve it for diagnosis and use a fresh disposable database for another attempt.

For manual browser/native QA, use the same isolated database and a local API instance with marketplace, pickup, cash collection, recipe pickup and delivery roster flags enabled. Do not enable live payment, delivery or external notification workers. Login as the desired buyer/vendor with the operator's demo password. The GitHub `marketplace-demo-seed.yml` workflow provisions a disposable database, verifies the real workflows and uploads a non-secret fixture summary. CI credentials are randomly generated and are not published. The CI instance is ephemeral, not a remotely accessible demo site.

## Suggested acceptance scenarios

- Browse food and hardware shops near Madina; adjust search radius.
- Try ordering sold-out cooking oil or additional egg trays while the original two are reserved.
- Submit competing waakye orders; share the same tracked ingredient capacity.
- Login as the vendor and inspect pending requests, acknowledge, collect exact cash and reopen a receipt.
- Switch to a different buyer; ensure merchant internal receipt IDs and other buyers' requests remain inaccessible.
- Inspect service menus and courier staff access. Sign in as courier.owner and open Delivery personnel to manage profiles. Sign in as rider.kofi to change only their own availability. Availability expires after 30 minutes. Do not claim delivery assignment or live tracking is functional until those workflows are implemented.
- Pending holds expire normally after 30 minutes; completed/cancelled/declined history persists.
