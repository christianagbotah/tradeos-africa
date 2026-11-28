BEGIN;
-- Explicitly opt-in. Existing tenants, private catalog and addresses stay private.
CREATE TABLE marketplace_storefronts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE RESTRICT,
 branch_id uuid NOT NULL UNIQUE,
 display_name text NOT NULL CHECK(length(display_name) BETWEEN 1 AND 100),
 category text NOT NULL CHECK(category IN ('FOOD','GROCERIES','ELECTRICAL','ELECTRONICS','CAR_WASH','LAUNDRY','SALON','HARDWARE','REPAIRS','OTHER')),
 locality text NOT NULL CHECK(length(locality) BETWEEN 1 AND 100),
 description text NOT NULL DEFAULT '' CHECK(length(description)<=500),
 currency_code char(3) NOT NULL,
 pickup boolean NOT NULL,
 delivery boolean NOT NULL,
 visit boolean NOT NULL,
 revision integer NOT NULL CHECK(revision>0),
 state text NOT NULL CHECK(state IN ('DRAFT','PENDING','PUBLISHED','REJECTED','PAUSED')),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(business_id,id),
 FOREIGN KEY(business_id,branch_id) REFERENCES branches(business_id,id) ON DELETE RESTRICT,
 CHECK(pickup OR delivery OR visit)
);
-- Public snapshot of individually chosen units. Catalog changes invalidate the
-- matching public unit until an owner resubmits; no private data is auto-exposed.
CREATE TABLE marketplace_storefront_units(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 storefront_id uuid NOT NULL REFERENCES marketplace_storefronts(id) ON DELETE CASCADE,
 item_id uuid NOT NULL REFERENCES catalog_items(id) ON DELETE CASCADE,
 unit_code text NOT NULL,
 item_name text NOT NULL,
 unit_label text NOT NULL,
 item_kind text NOT NULL CHECK(item_kind IN ('PRODUCT','SERVICE','PREPARED_PRODUCT')),
 price_minor bigint NOT NULL CHECK(price_minor BETWEEN 0 AND 9007199254740991),
 UNIQUE(storefront_id,item_id,unit_code)
);
CREATE TABLE marketplace_storefront_audit(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 storefront_id uuid NOT NULL REFERENCES marketplace_storefronts(id) ON DELETE RESTRICT,
 revision integer NOT NULL CHECK(revision>0),
 event_type text NOT NULL CHECK(event_type IN ('DRAFT_SAVED','SUBMITTED','PAUSED','APPROVED','REJECTED')),
 merchant_user_id uuid REFERENCES app_users(id) ON DELETE RESTRICT,
 platform_user_id uuid REFERENCES platform_users(id) ON DELETE RESTRICT,
 reason text NOT NULL DEFAULT '' CHECK(length(reason)<=300),
 occurred_at timestamptz NOT NULL DEFAULT now(),
 CHECK((merchant_user_id IS NOT NULL) <> (platform_user_id IS NOT NULL))
);
CREATE INDEX marketplace_storefront_discovery ON marketplace_storefronts(category,lower(locality),id) WHERE state='PUBLISHED';
CREATE INDEX marketplace_storefront_audit_history ON marketplace_storefront_audit(storefront_id,occurred_at);
COMMIT;
