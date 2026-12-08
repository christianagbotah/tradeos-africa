#!/usr/bin/env bash
set -euo pipefail
# Explicitly restricted to disposable GitHub-hosted runners.
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
export PGHOST=127.0.0.1 PGPORT=5432 PGUSER=tradeos PGPASSWORD=tradeos
export DATABASE_URL=postgresql://tradeos:tradeos@127.0.0.1:5432/tradeos_upgrade_ci
db=tradeos_upgrade_ci
base="$(mktemp -d)"
createdb "$db"
for f in packages/db/migrations/*.sql; do
  n="$(basename "$f" | cut -c1-4)"
  if (( 10#$n <= 60 )); then cp "$f" "$base/"; fi
done
test "$(find "$base" -name '*.sql' | wc -l)" -eq 60
pnpm --filter @tradeos/api exec tsx src/scripts/apply-migrations.ts "$base"
psql -X -v ON_ERROR_STOP=1 -d "$db" <<'SQL'
INSERT INTO businesses(id,name,business_type) VALUES ('11111111-1111-4111-8111-111111111111','Rehearsal shop','RETAIL_HARDWARE'), ('22222222-2222-4222-8222-222222222222','Second shop','RETAIL_HARDWARE');
INSERT INTO branches(id,business_id,name,code) VALUES ('33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111','Main','MAIN'), ('44444444-4444-4444-8444-444444444444','22222222-2222-4222-8222-222222222222','Main','MAIN');
INSERT INTO staff(id,business_id,display_name,role) VALUES ('55555555-5555-4555-8555-555555555555','11111111-1111-4111-8111-111111111111','Owner','OWNER'), ('66666666-6666-4666-8666-666666666666','11111111-1111-4111-8111-111111111111','Cashier','CASHIER');
INSERT INTO sales(id,business_id,branch_id,cashier_staff_id,status,currency_code,subtotal_net_minor,total_minor,client_mutation_id,completed_at) VALUES ('88888888-8888-4888-8888-888888888888','11111111-1111-4111-8111-111111111111','33333333-3333-4333-8333-333333333333','66666666-6666-4666-8666-666666666666','COMPLETED','GHS',2500,2500,'upgrade-sale',now());
INSERT INTO payments(id,business_id,branch_id,sale_id,amount_minor,currency_code,method,status,client_mutation_id) VALUES ('99999999-9999-4999-8999-999999999999','11111111-1111-4111-8111-111111111111','33333333-3333-4333-8333-333333333333','88888888-8888-4888-8888-888888888888',2500,'GHS','CASH','SUCCEEDED','upgrade-payment');
INSERT INTO cashbook_entries(business_id,branch_id,amount_delta_minor,currency_code,method,entry_type,source_type,source_id,actor_staff_id,idempotency_key,occurred_at,money_account_id)
 SELECT business_id,branch_id,2500,'GHS','CASH','SALE_RECEIPT','PAYMENT','99999999-9999-4999-8999-999999999999','66666666-6666-4666-8666-666666666666','upgrade-payment',now(),money_account_id FROM money_account_defaults WHERE branch_id='33333333-3333-4333-8333-333333333333' AND method='CASH';
INSERT INTO outbox_events(business_id,branch_id,aggregate_type,aggregate_id,event_type,payload) VALUES ('11111111-1111-4111-8111-111111111111','33333333-3333-4333-8333-333333333333','SALE','88888888-8888-4888-8888-888888888888','SALE_COMPLETED','{}');
SQL
# Additional historical events use genuine predecessor records. They deliberately
# remain unpublished until the actual durable consumer is invoked after upgrade.
psql -X -v ON_ERROR_STOP=1 -d "$db" <<'SQL'
-- Four additional distinct historical completed sales, with their actual payment and cashbook rows.
WITH extra_sales AS (
 INSERT INTO sales(business_id,branch_id,cashier_staff_id,status,currency_code,subtotal_net_minor,total_minor,client_mutation_id,completed_at)
 SELECT '11111111-1111-4111-8111-111111111111','33333333-3333-4333-8333-333333333333','66666666-6666-4666-8666-666666666666','COMPLETED','GHS',2500,2500,'upgrade-sale-extra-'||n,now()-n*interval '1 day'
 FROM generate_series(1,4) n RETURNING id,business_id,branch_id,client_mutation_id,completed_at
), extra_payments AS (
 INSERT INTO payments(business_id,branch_id,sale_id,amount_minor,currency_code,method,status,client_mutation_id,received_at)
 SELECT business_id,branch_id,id,2500,'GHS','CASH','SUCCEEDED',client_mutation_id||'-payment',completed_at FROM extra_sales
 RETURNING id,business_id,branch_id,sale_id,client_mutation_id,received_at
), extra_cashbook AS (
 INSERT INTO cashbook_entries(business_id,branch_id,amount_delta_minor,currency_code,method,entry_type,source_type,source_id,actor_staff_id,idempotency_key,occurred_at,money_account_id)
 SELECT p.business_id,p.branch_id,2500,'GHS','CASH','SALE_RECEIPT','PAYMENT',p.id,'66666666-6666-4666-8666-666666666666',p.client_mutation_id,p.received_at,d.money_account_id
 FROM extra_payments p JOIN money_account_defaults d ON d.business_id=p.business_id AND d.branch_id=p.branch_id AND d.method='CASH'
 RETURNING source_id
)
INSERT INTO outbox_events(business_id,branch_id,aggregate_type,aggregate_id,event_type,payload,occurred_at)
 SELECT s.business_id,s.branch_id,'SALE',s.id,'SALE_COMPLETED','{}',s.completed_at FROM extra_sales s JOIN extra_payments p ON p.sale_id=s.id JOIN extra_cashbook c ON c.source_id=p.id;
INSERT INTO suppliers(id,business_id,name) VALUES ('77777777-7777-4777-8777-777777777777','11111111-1111-4111-8111-111111111111','Synthetic supplier');
INSERT INTO purchases(id,business_id,branch_id,supplier_id,received_by_staff_id,status,currency_code,settlement_method,total_minor,client_mutation_id,received_at)
 VALUES ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','11111111-1111-4111-8111-111111111111','33333333-3333-4333-8333-333333333333','77777777-7777-4777-8777-777777777777','55555555-5555-4555-8555-555555555555','RECEIVED','GHS','CASH',0,'upgrade-purchase',now());
INSERT INTO outbox_events(business_id,branch_id,aggregate_type,aggregate_id,event_type,payload,occurred_at)
 VALUES ('11111111-1111-4111-8111-111111111111','33333333-3333-4333-8333-333333333333','PURCHASE','eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','PURCHASE_RECEIVED','{}',now()-interval '7 days');
SQL
pg_dump -Fc --no-owner --no-acl -d "$db" > "$base/baseline.dump"
createdb tradeos_upgrade_restored_ci
pg_restore --exit-on-error --no-owner --no-acl -d tradeos_upgrade_restored_ci "$base/baseline.dump"
psql -X -At -d "$db" -c "SELECT format('SELECT %L,count(*),md5(COALESCE(string_agg(to_jsonb(t)::text,chr(10) ORDER BY to_jsonb(t)::text),'''')) FROM %I.%I t;',table_name,table_schema,table_name) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name<>'lightworld_schema_migrations' ORDER BY table_name" > "$base/fingerprint.sql"
for spec in "$db:before" tradeos_upgrade_restored_ci:restored; do
 psql -X -At -v ON_ERROR_STOP=1 -d "${spec%:*}" -f "$base/fingerprint.sql" > "$base/${spec#*:}"
done
cmp "$base/before" "$base/restored"
export DATABASE_URL=postgresql://tradeos:tradeos@127.0.0.1:5432/tradeos_upgrade_restored_ci
migration_source="$(realpath packages/db/migrations)"
# Keep this historical 60 -> 82 rehearsal pinned to the reviewed migration set.
# The new 0084 kitchen proposal is tested independently by its synthetic schema workflow.
migration_dir="$base/review-migrations"
mkdir -p "$migration_dir"
find "$migration_source" -maxdepth 1 -type f -name '*.sql' ! -name '0084_kitchen_preparation_tickets.sql' ! -name '0085_salon_bookings.sql' ! -name '0086_salon_service_attributions.sql' ! -name '0087_customer_advance_receipts.sql' ! -name '0088_customer_advance_allocations.sql' ! -name '0089_customer_advance_cash_refunds.sql' ! -name '0090_parking_occupancy.sql' ! -name '0091_inventory_measured_recovery.sql' ! -name '0092_bar_tabs.sql' ! -name '0093_returnable_container_custody.sql' ! -name '0094_customer_stock_reservations.sql' ! -name '0095_salon_commission_settlements.sql' ! -name '0096_salon_tip_custody.sql' ! -name '0097_returnable_container_handovers.sql' -exec cp {} "$migration_dir"/ \;
test "$(find "$migration_dir" -maxdepth 1 -name '*.sql' | wc -l)" -eq 82
pnpm --filter @tradeos/api exec tsx src/scripts/apply-migrations.ts "$migration_dir"
test "$(psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT count(*) FROM lightworld_schema_migrations WHERE state='APPLIED'")" -eq 82
test "$(psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT count(*) FROM lightworld_schema_migrations")" -eq 82
psql -X -At -v ON_ERROR_STOP=1 -d tradeos_upgrade_restored_ci -f "$base/fingerprint.sql" > "$base/after"
cmp "$base/before" "$base/after"
pnpm --filter @tradeos/api exec tsx src/scripts/apply-migrations.ts "$migration_dir" | tee "$base/replay"
grep -F '0 applied, 82 already applied' "$base/replay"
psql -X -v ON_ERROR_STOP=1 -d tradeos_upgrade_restored_ci <<'SQL'
DO $$
BEGIN
 IF (SELECT role FROM staff WHERE id='66666666-6666-4666-8666-666666666666') <> 'CASHIER' THEN RAISE EXCEPTION 'cashier role changed'; END IF;
 IF EXISTS(SELECT 1 FROM branch_shift_sale_policy_events) OR EXISTS(SELECT 1 FROM pos_attendant_branch_assignments) THEN RAISE EXCEPTION 'unexpected opt-in/backfill'; END IF;
 IF EXISTS(SELECT 1 FROM marketplace_delivery_order_requests) OR EXISTS(SELECT 1 FROM marketplace_delivery_order_holds) OR EXISTS(SELECT 1 FROM marketplace_delivery_order_recipe_outputs) OR EXISTS(SELECT 1 FROM marketplace_delivery_order_events) THEN RAISE EXCEPTION 'unexpected delivery order backfill'; END IF;
 IF EXISTS(SELECT 1 FROM marketplace_delivery_quote_requests) OR EXISTS(SELECT 1 FROM marketplace_delivery_quote_lines) OR EXISTS(SELECT 1 FROM marketplace_delivery_quote_events) THEN RAISE EXCEPTION 'unexpected delivery quote backfill'; END IF;
 IF EXISTS(SELECT 1 FROM marketplace_delivery_riders) THEN RAISE EXCEPTION 'unexpected delivery roster backfill'; END IF;
 IF EXISTS(SELECT 1 FROM marketplace_pickup_recipe_outputs) THEN RAISE EXCEPTION 'unexpected recipe hold backfill'; END IF;
 IF EXISTS(SELECT 1 FROM marketplace_pickup_completions) THEN RAISE EXCEPTION 'unexpected marketplace pickup completion'; END IF;
 IF EXISTS(SELECT 1 FROM marketplace_stock_holds) THEN RAISE EXCEPTION 'unexpected marketplace stock hold'; END IF;
 IF EXISTS(SELECT 1 FROM marketplace_pickup_requests) OR EXISTS(SELECT 1 FROM marketplace_pickup_request_lines) OR EXISTS(SELECT 1 FROM marketplace_pickup_request_events) THEN RAISE EXCEPTION 'unexpected marketplace pickup request'; END IF;
 IF EXISTS(SELECT 1 FROM marketplace_storefronts) OR EXISTS(SELECT 1 FROM marketplace_storefront_units) OR EXISTS(SELECT 1 FROM marketplace_storefront_audit) THEN RAISE EXCEPTION 'unexpected marketplace publication'; END IF;
 IF EXISTS(SELECT 1 FROM internal_event_feed_attempts) THEN RAISE EXCEPTION 'unexpected event retry backfill'; END IF;
 IF EXISTS(SELECT 1 FROM programme_organisations) OR EXISTS(SELECT 1 FROM programme_memberships) OR EXISTS(SELECT 1 FROM programmes) OR EXISTS(SELECT 1 FROM programme_cohorts) OR EXISTS(SELECT 1 FROM programme_participants) OR EXISTS(SELECT 1 FROM programme_enrolments) OR EXISTS(SELECT 1 FROM programme_requests) OR EXISTS(SELECT 1 FROM programme_audit_events) OR EXISTS(SELECT 1 FROM programme_training_pathways) OR EXISTS(SELECT 1 FROM programme_training_placements) OR EXISTS(SELECT 1 FROM programme_training_progress) OR EXISTS(SELECT 1 FROM programme_equipment_units) OR EXISTS(SELECT 1 FROM programme_equipment_allocations) OR EXISTS(SELECT 1 FROM programme_literacy_lessons) OR EXISTS(SELECT 1 FROM programme_literacy_attempts) OR EXISTS(SELECT 1 FROM programme_business_links) THEN RAISE EXCEPTION 'unexpected programme backfill'; END IF;
 IF (SELECT sum(amount_delta_minor) FROM cashbook_entries WHERE business_id='11111111-1111-4111-8111-111111111111') IS DISTINCT FROM 12500 THEN RAISE EXCEPTION 'ledger balance changed'; END IF;
 INSERT INTO staff(id,business_id,display_name,role) VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111','Attendant','POS_ATTENDANT');
 BEGIN
  INSERT INTO pos_attendant_branch_assignments(business_id,staff_id,branch_id,assigned_by_staff_id) VALUES ('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','44444444-4444-4444-8444-444444444444','55555555-5555-4555-8555-555555555555');
  RAISE EXCEPTION 'cross-tenant assignment unexpectedly accepted';
 EXCEPTION WHEN foreign_key_violation THEN NULL;
 END;
 INSERT INTO pos_attendant_branch_assignments(business_id,staff_id,branch_id,assigned_by_staff_id) VALUES ('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','33333333-3333-4333-8333-333333333333','55555555-5555-4555-8555-555555555555');
 INSERT INTO programme_organisations(id,name) VALUES ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','Synthetic programme A'), ('cccccccc-cccc-4ccc-8ccc-cccccccccccc','Synthetic programme B');
 INSERT INTO programmes(id,organisation_id,name) VALUES ('dddddddd-dddd-4ddd-8ddd-dddddddddddd','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','Training A');
 BEGIN
  INSERT INTO programme_cohorts(organisation_id,programme_id,name,capacity) VALUES ('cccccccc-cccc-4ccc-8ccc-cccccccccccc','dddddddd-dddd-4ddd-8ddd-dddddddddddd','Foreign cohort',1);
  RAISE EXCEPTION 'cross-organisation cohort unexpectedly accepted';
 EXCEPTION WHEN foreign_key_violation THEN NULL;
 END;
 INSERT INTO programme_cohorts(organisation_id,programme_id,name,capacity) VALUES ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','dddddddd-dddd-4ddd-8ddd-dddddddddddd','Cohort A',1);
END $$;
SQL
# Capture all pre-existing baseline tables AFTER the migration constraint tests,
# then allow only outbox published_at to change during real consumer delivery.
grep -v "FROM public.outbox_events t;" "$base/fingerprint.sql" > "$base/non-outbox.sql"
test "$(wc -l < "$base/non-outbox.sql")" -eq "$(( $(wc -l < "$base/fingerprint.sql") - 1 ))"
psql -X -At -v ON_ERROR_STOP=1 -d tradeos_upgrade_restored_ci -f "$base/non-outbox.sql" > "$base/before-feed"
psql -X -At -v ON_ERROR_STOP=1 -d tradeos_upgrade_restored_ci -c "SELECT to_jsonb(o)-'published_at' FROM outbox_events o ORDER BY id" > "$base/source-before"
pnpm --filter @tradeos/api exec tsx src/scripts/rehearse-historical-feed.ts
psql -X -At -v ON_ERROR_STOP=1 -d tradeos_upgrade_restored_ci -f "$base/non-outbox.sql" > "$base/after-feed"
psql -X -At -v ON_ERROR_STOP=1 -d tradeos_upgrade_restored_ci -c "SELECT to_jsonb(o)-'published_at' FROM outbox_events o ORDER BY id" > "$base/source-after"
cmp "$base/before-feed" "$base/after-feed"
cmp "$base/source-before" "$base/source-after"
printf 'Upgrade rehearsal passed: 60 -> 82, existing table fingerprints preserved, replay and tenant constraints verified. Synthetic data only.\n'
printf 'Historical outbox rehearsal passed: real durable feed acknowledgement; no other baseline row changes.\n'

# Rehearse the additional kitchen schema on the SAME restored and reconciled
# predecessor, rather than only a fresh synthetic database.
# Preserve fingerprints of every pre-kitchen table, including feed receipts.
psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT format('SELECT %L,count(*),md5(COALESCE(string_agg(to_jsonb(t)::text,chr(10) ORDER BY to_jsonb(t)::text),'''')) FROM %I.%I t;',table_name,table_schema,table_name) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name<>'lightworld_schema_migrations' ORDER BY table_name" > "$base/pre-kitchen.sql"
psql -X -At -v ON_ERROR_STOP=1 -d tradeos_upgrade_restored_ci -f "$base/pre-kitchen.sql" > "$base/pre-kitchen"
test "$(find "$migration_source" -maxdepth 1 -type f -name '*.sql' | wc -l)" -eq 96
kitchen_dir="$base/kitchen-inventory"
mkdir "$kitchen_dir"
find "$migration_source" -maxdepth 1 -type f -name '*.sql' ! -name '0085_salon_bookings.sql' ! -name '0086_salon_service_attributions.sql' ! -name '0087_customer_advance_receipts.sql' ! -name '0088_customer_advance_allocations.sql' ! -name '0089_customer_advance_cash_refunds.sql' ! -name '0090_parking_occupancy.sql' ! -name '0091_inventory_measured_recovery.sql' ! -name '0092_bar_tabs.sql' ! -name '0093_returnable_container_custody.sql' ! -name '0094_customer_stock_reservations.sql' ! -name '0095_salon_commission_settlements.sql' ! -name '0096_salon_tip_custody.sql' ! -name '0097_returnable_container_handovers.sql' -exec cp {} "$kitchen_dir"/ \;
test "$(find "$kitchen_dir" -maxdepth 1 -type f -name '*.sql' | wc -l)" -eq 83
test -f "$migration_source/0084_kitchen_preparation_tickets.sql"
test -z "$(find "$migration_source" -maxdepth 1 -name '0083*.sql' -print)"
pnpm --filter @tradeos/api exec tsx src/scripts/apply-migrations.ts "$kitchen_dir" | tee "$base/kitchen-upgrade"
grep -F '1 applied, 82 already applied' "$base/kitchen-upgrade"
test "$(psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT count(*) FROM lightworld_schema_migrations WHERE state='APPLIED'")" -eq 83
test "$(psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT count(*) FROM lightworld_schema_migrations")" -eq 83
test "$(psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT count(*) FROM kitchen_preparation_tickets")" -eq 0
test "$(psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT count(*) FROM business_event_feed")" -eq 6
test "$(psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT count(*) FROM outbox_events WHERE published_at IS NULL")" -eq 0
pnpm --filter @tradeos/api exec tsx src/scripts/apply-migrations.ts "$kitchen_dir" | tee "$base/kitchen-replay"
grep -F '0 applied, 83 already applied' "$base/kitchen-replay"
psql -X -At -v ON_ERROR_STOP=1 -d tradeos_upgrade_restored_ci -f "$base/pre-kitchen.sql" > "$base/post-kitchen"
cmp "$base/pre-kitchen" "$base/post-kitchen"
printf 'Combined upgrade verified: schema 60 -> 82 -> 83 files including 0084; six reconciled historical events and all pre-kitchen tables preserved. Synthetic only.\n'

# Verify the proposed salon migration on the same restored predecessor.
salon_dir="$base/salon-inventory"
mkdir "$salon_dir"
find "$migration_source" -maxdepth 1 -type f -name '*.sql' ! -name '0086_salon_service_attributions.sql' ! -name '0087_customer_advance_receipts.sql' ! -name '0088_customer_advance_allocations.sql' ! -name '0089_customer_advance_cash_refunds.sql' ! -name '0090_parking_occupancy.sql' ! -name '0091_inventory_measured_recovery.sql' ! -name '0092_bar_tabs.sql' ! -name '0093_returnable_container_custody.sql' ! -name '0094_customer_stock_reservations.sql' ! -name '0095_salon_commission_settlements.sql' ! -name '0096_salon_tip_custody.sql' ! -name '0097_returnable_container_handovers.sql' -exec cp {} "$salon_dir"/ \;
test "$(find "$salon_dir" -maxdepth 1 -type f -name '*.sql' | wc -l)" -eq 84
psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT format('SELECT %L,count(*),md5(COALESCE(string_agg(to_jsonb(t)::text,chr(10) ORDER BY to_jsonb(t)::text),'''')) FROM %I.%I t;',table_name,table_schema,table_name) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name<>'lightworld_schema_migrations' ORDER BY table_name" > "$base/pre-salon.sql"
psql -X -At -v ON_ERROR_STOP=1 -d tradeos_upgrade_restored_ci -f "$base/pre-salon.sql" > "$base/pre-salon"
pnpm --filter @tradeos/api exec tsx src/scripts/apply-migrations.ts "$salon_dir" | tee "$base/salon-upgrade"
grep -F '1 applied, 83 already applied' "$base/salon-upgrade"
test "$(psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT count(*) FROM lightworld_schema_migrations WHERE state='APPLIED'")" -eq 84
test "$(psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT count(*) FROM salon_bookings")" -eq 0
pnpm --filter @tradeos/api exec tsx src/scripts/apply-migrations.ts "$salon_dir" | tee "$base/salon-replay"
grep -F '0 applied, 84 already applied' "$base/salon-replay"
psql -X -At -v ON_ERROR_STOP=1 -d tradeos_upgrade_restored_ci -f "$base/pre-salon.sql" > "$base/post-salon"
cmp "$base/pre-salon" "$base/post-salon"
printf 'Salon migration rehearsal passed; existing table fingerprints preserved. Synthetic only.\n'

# Verify proposed attribution migration on the same restored synthetic data.
attribution_dir="$base/attribution-inventory"
mkdir "$attribution_dir"
find "$migration_source" -maxdepth 1 -type f -name '*.sql' ! -name '0087_customer_advance_receipts.sql' ! -name '0088_customer_advance_allocations.sql' ! -name '0089_customer_advance_cash_refunds.sql' ! -name '0090_parking_occupancy.sql' ! -name '0091_inventory_measured_recovery.sql' ! -name '0092_bar_tabs.sql' ! -name '0093_returnable_container_custody.sql' ! -name '0094_customer_stock_reservations.sql' ! -name '0095_salon_commission_settlements.sql' ! -name '0096_salon_tip_custody.sql' ! -name '0097_returnable_container_handovers.sql' -exec cp {} "$attribution_dir"/ \;
test "$(find "$attribution_dir" -maxdepth 1 -type f -name '*.sql' | wc -l)" -eq 85
psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT format('SELECT %L,count(*),md5(COALESCE(string_agg(to_jsonb(t)::text,chr(10) ORDER BY to_jsonb(t)::text),'''')) FROM %I.%I t;',table_name,table_schema,table_name) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name<>'lightworld_schema_migrations' ORDER BY table_name" > "$base/pre-attribution.sql"
psql -X -At -v ON_ERROR_STOP=1 -d tradeos_upgrade_restored_ci -f "$base/pre-attribution.sql" > "$base/pre-attribution"
pnpm --filter @tradeos/api exec tsx src/scripts/apply-migrations.ts "$attribution_dir" | tee "$base/attribution-upgrade"
grep -F '1 applied, 84 already applied' "$base/attribution-upgrade"
test "$(psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT count(*) FROM lightworld_schema_migrations WHERE state='APPLIED'")" -eq 85
test "$(psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT count(*) FROM salon_service_attribution_events")" -eq 0
pnpm --filter @tradeos/api exec tsx src/scripts/apply-migrations.ts "$attribution_dir" | tee "$base/attribution-replay"
grep -F '0 applied, 85 already applied' "$base/attribution-replay"
psql -X -At -v ON_ERROR_STOP=1 -d tradeos_upgrade_restored_ci -f "$base/pre-attribution.sql" > "$base/post-attribution"
cmp "$base/pre-attribution" "$base/post-attribution"
printf 'Attribution migration rehearsal passed. Synthetic only.\n'

# Verify cash advance receipt migration on the same restored synthetic data.
advance_dir="$base/advance-inventory"
mkdir "$advance_dir"
find "$migration_source" -maxdepth 1 -type f -name '*.sql' ! -name '0088_customer_advance_allocations.sql' ! -name '0089_customer_advance_cash_refunds.sql' ! -name '0090_parking_occupancy.sql' ! -name '0091_inventory_measured_recovery.sql' ! -name '0092_bar_tabs.sql' ! -name '0093_returnable_container_custody.sql' ! -name '0094_customer_stock_reservations.sql' ! -name '0095_salon_commission_settlements.sql' ! -name '0096_salon_tip_custody.sql' ! -name '0097_returnable_container_handovers.sql' -exec cp {} "$advance_dir"/ \;
test "$(find "$advance_dir" -maxdepth 1 -type f -name '*.sql' | wc -l)" -eq 86
psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT format('SELECT %L,count(*),md5(COALESCE(string_agg(to_jsonb(t)::text,chr(10) ORDER BY to_jsonb(t)::text),'''')) FROM %I.%I t;',table_name,table_schema,table_name) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name<>'lightworld_schema_migrations' ORDER BY table_name" > "$base/pre-advance.sql"
psql -X -At -v ON_ERROR_STOP=1 -d tradeos_upgrade_restored_ci -f "$base/pre-advance.sql" > "$base/pre-advance"
pnpm --filter @tradeos/api exec tsx src/scripts/apply-migrations.ts "$advance_dir" | tee "$base/advance-upgrade"
grep -F '1 applied, 85 already applied' "$base/advance-upgrade"
test "$(psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT count(*) FROM lightworld_schema_migrations WHERE state='APPLIED'")" -eq 86
test "$(psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT count(*) FROM customer_advance_receipts")" -eq 0
pnpm --filter @tradeos/api exec tsx src/scripts/apply-migrations.ts "$advance_dir" | tee "$base/advance-replay"
grep -F '0 applied, 86 already applied' "$base/advance-replay"
psql -X -At -v ON_ERROR_STOP=1 -d tradeos_upgrade_restored_ci -f "$base/pre-advance.sql" > "$base/post-advance"
cmp "$base/pre-advance" "$base/post-advance"
printf 'Customer advance receipt migration rehearsal passed. Synthetic only.\n'

# Verify allocation proposal without altering existing data.
allocation_dir="$base/allocation-inventory"
mkdir "$allocation_dir"
find "$migration_source" -maxdepth 1 -type f -name '*.sql' ! -name '0089_customer_advance_cash_refunds.sql' ! -name '0090_parking_occupancy.sql' ! -name '0091_inventory_measured_recovery.sql' ! -name '0092_bar_tabs.sql' ! -name '0093_returnable_container_custody.sql' ! -name '0094_customer_stock_reservations.sql' ! -name '0095_salon_commission_settlements.sql' ! -name '0096_salon_tip_custody.sql' ! -name '0097_returnable_container_handovers.sql' -exec cp {} "$allocation_dir"/ \;
test "$(find "$allocation_dir" -maxdepth 1 -type f -name '*.sql' | wc -l)" -eq 87
psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT format('SELECT %L,count(*),md5(COALESCE(string_agg(to_jsonb(t)::text,chr(10) ORDER BY to_jsonb(t)::text),'''')) FROM %I.%I t;',table_name,table_schema,table_name) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name<>'lightworld_schema_migrations' ORDER BY table_name" > "$base/pre-allocation.sql"
psql -X -At -v ON_ERROR_STOP=1 -d tradeos_upgrade_restored_ci -f "$base/pre-allocation.sql" > "$base/pre-allocation"
pnpm --filter @tradeos/api exec tsx src/scripts/apply-migrations.ts "$allocation_dir" | tee "$base/allocation-upgrade"
grep -F '1 applied, 86 already applied' "$base/allocation-upgrade"
test "$(psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT count(*) FROM lightworld_schema_migrations WHERE state='APPLIED'")" -eq 87
test "$(psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT count(*) FROM customer_advance_allocations")" -eq 0
pnpm --filter @tradeos/api exec tsx src/scripts/apply-migrations.ts "$allocation_dir" | tee "$base/allocation-replay"
grep -F '0 applied, 87 already applied' "$base/allocation-replay"
psql -X -At -v ON_ERROR_STOP=1 -d tradeos_upgrade_restored_ci -f "$base/pre-allocation.sql" > "$base/post-allocation"
cmp "$base/pre-allocation" "$base/post-allocation"
printf 'Customer advance allocation migration rehearsal passed. Synthetic only.\n'

# Verify refund proposal without altering existing data.
refund_dir="$base/refund-inventory"
mkdir "$refund_dir"
find "$migration_source" -maxdepth 1 -type f -name '*.sql' ! -name '0090_parking_occupancy.sql' ! -name '0091_inventory_measured_recovery.sql' ! -name '0092_bar_tabs.sql' ! -name '0093_returnable_container_custody.sql' ! -name '0094_customer_stock_reservations.sql' ! -name '0095_salon_commission_settlements.sql' ! -name '0096_salon_tip_custody.sql' ! -name '0097_returnable_container_handovers.sql' -exec cp {} "$refund_dir"/ \;
test "$(find "$refund_dir" -maxdepth 1 -type f -name '*.sql' | wc -l)" -eq 88
psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT format('SELECT %L,count(*),md5(COALESCE(string_agg(to_jsonb(t)::text,chr(10) ORDER BY to_jsonb(t)::text),'''')) FROM %I.%I t;',table_name,table_schema,table_name) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name<>'lightworld_schema_migrations' ORDER BY table_name" > "$base/pre-refund.sql"
psql -X -At -v ON_ERROR_STOP=1 -d tradeos_upgrade_restored_ci -f "$base/pre-refund.sql" > "$base/pre-refund"
pnpm --filter @tradeos/api exec tsx src/scripts/apply-migrations.ts "$refund_dir" | tee "$base/refund-upgrade"
grep -F '1 applied, 87 already applied' "$base/refund-upgrade"
test "$(psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT count(*) FROM lightworld_schema_migrations WHERE state='APPLIED'")" -eq 88
test "$(psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT count(*) FROM customer_advance_refund_payments")" -eq 0
pnpm --filter @tradeos/api exec tsx src/scripts/apply-migrations.ts "$refund_dir" | tee "$base/refund-replay"
grep -F '0 applied, 88 already applied' "$base/refund-replay"
psql -X -At -v ON_ERROR_STOP=1 -d tradeos_upgrade_restored_ci -f "$base/pre-refund.sql" > "$base/post-refund"
cmp "$base/pre-refund" "$base/post-refund"
printf 'Customer advance cash refund migration rehearsal passed. Synthetic only.\n'

# Verify parking proposal without altering existing data.
parking_dir="$base/parking-inventory"
mkdir "$parking_dir"
find "$migration_source" -maxdepth 1 -type f -name '*.sql' ! -name '0091_inventory_measured_recovery.sql' ! -name '0092_bar_tabs.sql' ! -name '0093_returnable_container_custody.sql' ! -name '0094_customer_stock_reservations.sql' ! -name '0095_salon_commission_settlements.sql' ! -name '0096_salon_tip_custody.sql' ! -name '0097_returnable_container_handovers.sql' -exec cp {} "$parking_dir"/ \;
test "$(find "$parking_dir" -maxdepth 1 -type f -name '*.sql' | wc -l)" -eq 89
psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT format('SELECT %L,count(*),md5(COALESCE(string_agg(to_jsonb(t)::text,chr(10) ORDER BY to_jsonb(t)::text),'''')) FROM %I.%I t;',table_name,table_schema,table_name) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name<>'lightworld_schema_migrations' ORDER BY table_name" > "$base/pre-parking.sql"
psql -X -At -v ON_ERROR_STOP=1 -d tradeos_upgrade_restored_ci -f "$base/pre-parking.sql" > "$base/pre-parking"
pnpm --filter @tradeos/api exec tsx src/scripts/apply-migrations.ts "$parking_dir" | tee "$base/parking-upgrade"
grep -F '1 applied, 88 already applied' "$base/parking-upgrade"
test "$(psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT count(*) FROM lightworld_schema_migrations WHERE state='APPLIED'")" -eq 89
test "$(psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT count(*) FROM parking_sessions")" -eq 0
pnpm --filter @tradeos/api exec tsx src/scripts/apply-migrations.ts "$parking_dir" | tee "$base/parking-replay"
grep -F '0 applied, 89 already applied' "$base/parking-replay"
psql -X -At -v ON_ERROR_STOP=1 -d tradeos_upgrade_restored_ci -f "$base/pre-parking.sql" > "$base/post-parking"
cmp "$base/pre-parking" "$base/post-parking"
printf 'Parking occupancy migration rehearsal passed. Synthetic only.\n'

# Verify measured recovery proposal without altering existing data.
recovery_dir="$base/recovery-inventory"
mkdir "$recovery_dir"
find "$migration_source" -maxdepth 1 -type f -name '*.sql' ! -name '0092_bar_tabs.sql' ! -name '0093_returnable_container_custody.sql' ! -name '0094_customer_stock_reservations.sql' ! -name '0095_salon_commission_settlements.sql' ! -name '0096_salon_tip_custody.sql' ! -name '0097_returnable_container_handovers.sql' -exec cp {} "$recovery_dir"/ \;
test "$(find "$recovery_dir" -maxdepth 1 -type f -name '*.sql' | wc -l)" -eq 90
psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT format('SELECT %L,count(*),md5(COALESCE(string_agg(to_jsonb(t)::text,chr(10) ORDER BY to_jsonb(t)::text),'''')) FROM %I.%I t;',table_name,table_schema,table_name) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name<>'lightworld_schema_migrations' ORDER BY table_name" > "$base/pre-recovery.sql"
psql -X -At -v ON_ERROR_STOP=1 -d tradeos_upgrade_restored_ci -f "$base/pre-recovery.sql" > "$base/pre-recovery"
pnpm --filter @tradeos/api exec tsx src/scripts/apply-migrations.ts "$recovery_dir" | tee "$base/recovery-upgrade"
grep -F '1 applied, 89 already applied' "$base/recovery-upgrade"
test "$(psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT count(*) FROM lightworld_schema_migrations WHERE state='APPLIED'")" -eq 90
test "$(psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT count(*) FROM inventory_recoveries")" -eq 0
pnpm --filter @tradeos/api exec tsx src/scripts/apply-migrations.ts "$recovery_dir" | tee "$base/recovery-replay"
grep -F '0 applied, 90 already applied' "$base/recovery-replay"
psql -X -At -v ON_ERROR_STOP=1 -d tradeos_upgrade_restored_ci -f "$base/pre-recovery.sql" > "$base/post-recovery"
cmp "$base/pre-recovery" "$base/post-recovery"
printf 'Measured inventory recovery migration rehearsal passed. Synthetic only.\n'

# Verify bar tab proposal without altering existing data.
bar_dir="$base/bar-tab-inventory"
mkdir "$bar_dir"
find "$migration_source" -maxdepth 1 -type f -name '*.sql' ! -name '0093_returnable_container_custody.sql' ! -name '0094_customer_stock_reservations.sql' ! -name '0095_salon_commission_settlements.sql' ! -name '0096_salon_tip_custody.sql' ! -name '0097_returnable_container_handovers.sql' -exec cp {} "$bar_dir"/ \;
test "$(find "$bar_dir" -maxdepth 1 -type f -name '*.sql' | wc -l)" -eq 91
psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT format('SELECT %L,count(*),md5(COALESCE(string_agg(to_jsonb(t)::text,chr(10) ORDER BY to_jsonb(t)::text),'''')) FROM %I.%I t;',table_name,table_schema,table_name) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name<>'lightworld_schema_migrations' ORDER BY table_name" > "$base/pre-bar-tabs.sql"
psql -X -At -v ON_ERROR_STOP=1 -d tradeos_upgrade_restored_ci -f "$base/pre-bar-tabs.sql" > "$base/pre-bar-tabs"
pnpm --filter @tradeos/api exec tsx src/scripts/apply-migrations.ts "$bar_dir" | tee "$base/bar-tabs-upgrade"
grep -F '1 applied, 90 already applied' "$base/bar-tabs-upgrade"
test "$(psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT count(*) FROM lightworld_schema_migrations WHERE state='APPLIED'")" -eq 91
test "$(psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT count(*) FROM bar_tabs")" -eq 0
pnpm --filter @tradeos/api exec tsx src/scripts/apply-migrations.ts "$bar_dir" | tee "$base/bar-tabs-replay"
grep -F '0 applied, 91 already applied' "$base/bar-tabs-replay"
psql -X -At -v ON_ERROR_STOP=1 -d tradeos_upgrade_restored_ci -f "$base/pre-bar-tabs.sql" > "$base/post-bar-tabs"
cmp "$base/pre-bar-tabs" "$base/post-bar-tabs"
printf 'Bar tab migration rehearsal passed. Synthetic only.\n'

# Verify container custody proposal without altering existing data.
container_dir="$base/container-inventory"
mkdir "$container_dir"
find "$migration_source" -maxdepth 1 -type f -name '*.sql' ! -name '0094_customer_stock_reservations.sql' ! -name '0095_salon_commission_settlements.sql' ! -name '0096_salon_tip_custody.sql' ! -name '0097_returnable_container_handovers.sql' -exec cp {} "$container_dir"/ \;
test "$(find "$container_dir" -maxdepth 1 -type f -name '*.sql' | wc -l)" -eq 92
psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT format('SELECT %L,count(*),md5(COALESCE(string_agg(to_jsonb(t)::text,chr(10) ORDER BY to_jsonb(t)::text),'''')) FROM %I.%I t;',table_name,table_schema,table_name) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name<>'lightworld_schema_migrations' ORDER BY table_name" > "$base/pre-containers.sql"
psql -X -At -v ON_ERROR_STOP=1 -d tradeos_upgrade_restored_ci -f "$base/pre-containers.sql" > "$base/pre-containers"
pnpm --filter @tradeos/api exec tsx src/scripts/apply-migrations.ts "$container_dir" | tee "$base/containers-upgrade"
grep -F '1 applied, 91 already applied' "$base/containers-upgrade"
test "$(psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT count(*) FROM lightworld_schema_migrations WHERE state='APPLIED'")" -eq 92
test "$(psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT count(*) FROM returnable_container_events")" -eq 0
pnpm --filter @tradeos/api exec tsx src/scripts/apply-migrations.ts "$container_dir" | tee "$base/containers-replay"
grep -F '0 applied, 92 already applied' "$base/containers-replay"
psql -X -At -v ON_ERROR_STOP=1 -d tradeos_upgrade_restored_ci -f "$base/pre-containers.sql" > "$base/post-containers"
cmp "$base/pre-containers" "$base/post-containers"
printf 'Returnable container custody migration rehearsal passed. Synthetic only.\n'

# Verify customer stock reservation proposal without altering existing data.
reservation_dir="$base/reservation-inventory"
mkdir "$reservation_dir"
find "$migration_source" -maxdepth 1 -type f -name '*.sql' ! -name '0095_salon_commission_settlements.sql' ! -name '0096_salon_tip_custody.sql' ! -name '0097_returnable_container_handovers.sql' -exec cp {} "$reservation_dir"/ \;
test "$(find "$reservation_dir" -maxdepth 1 -type f -name '*.sql' | wc -l)" -eq 93
psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT format('SELECT %L,count(*),md5(COALESCE(string_agg(to_jsonb(t)::text,chr(10) ORDER BY to_jsonb(t)::text),'''')) FROM %I.%I t;',table_name,table_schema,table_name) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name<>'lightworld_schema_migrations' ORDER BY table_name" > "$base/pre-reservations.sql"
psql -X -At -v ON_ERROR_STOP=1 -d tradeos_upgrade_restored_ci -f "$base/pre-reservations.sql" > "$base/pre-reservations"
pnpm --filter @tradeos/api exec tsx src/scripts/apply-migrations.ts "$reservation_dir" | tee "$base/reservations-upgrade"
grep -F '1 applied, 92 already applied' "$base/reservations-upgrade"
test "$(psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT count(*) FROM lightworld_schema_migrations WHERE state='APPLIED'")" -eq 93
test "$(psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT count(*) FROM customer_stock_reservations")" -eq 0
pnpm --filter @tradeos/api exec tsx src/scripts/apply-migrations.ts "$reservation_dir" | tee "$base/reservations-replay"
grep -F '0 applied, 93 already applied' "$base/reservations-replay"
psql -X -At -v ON_ERROR_STOP=1 -d tradeos_upgrade_restored_ci -f "$base/pre-reservations.sql" > "$base/post-reservations"
cmp "$base/pre-reservations" "$base/post-reservations"
printf 'Customer stock reservation migration rehearsal passed. Synthetic only.\n'

# Verify salon commission settlement proposal without altering existing data.
settlement_dir="$base/settlement-inventory"
mkdir "$settlement_dir"
find "$migration_source" -maxdepth 1 -type f -name '*.sql' ! -name '0096_salon_tip_custody.sql' ! -name '0097_returnable_container_handovers.sql' -exec cp {} "$settlement_dir"/ \;
test "$(find "$settlement_dir" -maxdepth 1 -type f -name '*.sql' | wc -l)" -eq 94
psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT format('SELECT %L,count(*),md5(COALESCE(string_agg(to_jsonb(t)::text,chr(10) ORDER BY to_jsonb(t)::text),'''')) FROM %I.%I t;',table_name,table_schema,table_name) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name<>'lightworld_schema_migrations' ORDER BY table_name" > "$base/pre-settlements.sql"
psql -X -At -v ON_ERROR_STOP=1 -d tradeos_upgrade_restored_ci -f "$base/pre-settlements.sql" > "$base/pre-settlements"
pnpm --filter @tradeos/api exec tsx src/scripts/apply-migrations.ts "$settlement_dir" | tee "$base/settlements-upgrade"
grep -F '1 applied, 93 already applied' "$base/settlements-upgrade"
test "$(psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT count(*) FROM lightworld_schema_migrations WHERE state='APPLIED'")" -eq 94
test "$(psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT count(*) FROM salon_commission_approvals")" -eq 0
pnpm --filter @tradeos/api exec tsx src/scripts/apply-migrations.ts "$settlement_dir" | tee "$base/settlements-replay"
grep -F '0 applied, 94 already applied' "$base/settlements-replay"
psql -X -At -v ON_ERROR_STOP=1 -d tradeos_upgrade_restored_ci -f "$base/pre-settlements.sql" > "$base/post-settlements"
cmp "$base/pre-settlements" "$base/post-settlements"
printf 'Salon commission settlements migration rehearsal passed. Synthetic only.\n'

# Verify salon tip custody proposal without altering existing data.
tips_dir="$base/tip-inventory"
mkdir "$tips_dir"
find "$migration_source" -maxdepth 1 -type f -name '*.sql' ! -name '0097_returnable_container_handovers.sql' -exec cp {} "$tips_dir"/ \;
test "$(find "$tips_dir" -maxdepth 1 -type f -name '*.sql' | wc -l)" -eq 95
psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT format('SELECT %L,count(*),md5(COALESCE(string_agg(to_jsonb(t)::text,chr(10) ORDER BY to_jsonb(t)::text),'''')) FROM %I.%I t;',table_name,table_schema,table_name) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name<>'lightworld_schema_migrations' ORDER BY table_name" > "$base/pre-tips.sql"
psql -X -At -v ON_ERROR_STOP=1 -d tradeos_upgrade_restored_ci -f "$base/pre-tips.sql" > "$base/pre-tips"
pnpm --filter @tradeos/api exec tsx src/scripts/apply-migrations.ts "$tips_dir" | tee "$base/tips-upgrade"
grep -F '1 applied, 94 already applied' "$base/tips-upgrade"
test "$(psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT count(*) FROM lightworld_schema_migrations WHERE state='APPLIED'")" -eq 95
test "$(psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT count(*) FROM salon_tip_movements")" -eq 0
pnpm --filter @tradeos/api exec tsx src/scripts/apply-migrations.ts "$tips_dir" | tee "$base/tips-replay"
grep -F '0 applied, 95 already applied' "$base/tips-replay"
psql -X -At -v ON_ERROR_STOP=1 -d tradeos_upgrade_restored_ci -f "$base/pre-tips.sql" > "$base/post-tips"
cmp "$base/pre-tips" "$base/post-tips"
printf 'Salon tip custody migration rehearsal passed. Synthetic only.\n'

# Verify container handover proposal without altering existing data.
psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT format('SELECT %L,count(*),md5(COALESCE(string_agg(to_jsonb(t)::text,chr(10) ORDER BY to_jsonb(t)::text),'''')) FROM %I.%I t;',table_name,table_schema,table_name) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name<>'lightworld_schema_migrations' ORDER BY table_name" > "$base/pre-handovers.sql"
psql -X -At -v ON_ERROR_STOP=1 -d tradeos_upgrade_restored_ci -f "$base/pre-handovers.sql" > "$base/pre-handovers"
pnpm --filter @tradeos/api exec tsx src/scripts/apply-migrations.ts "$migration_source" | tee "$base/handovers-upgrade"
grep -F '1 applied, 95 already applied' "$base/handovers-upgrade"
test "$(psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT count(*) FROM lightworld_schema_migrations WHERE state='APPLIED'")" -eq 96
test "$(psql -X -At -d tradeos_upgrade_restored_ci -c "SELECT count(*) FROM returnable_container_handovers")" -eq 0
pnpm --filter @tradeos/api exec tsx src/scripts/apply-migrations.ts "$migration_source" | tee "$base/handovers-replay"
grep -F '0 applied, 96 already applied' "$base/handovers-replay"
psql -X -At -v ON_ERROR_STOP=1 -d tradeos_upgrade_restored_ci -f "$base/pre-handovers.sql" > "$base/post-handovers"
cmp "$base/pre-handovers" "$base/post-handovers"
printf 'Container handover migration rehearsal passed. Synthetic only.\n'
