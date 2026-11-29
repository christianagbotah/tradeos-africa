BEGIN;
-- Requests are not sales, reservations, invoices, payments or dispatch jobs.
CREATE UNIQUE INDEX marketplace_storefront_full_scope ON marketplace_storefronts(business_id,branch_id,id);
CREATE TABLE marketplace_pickup_requests(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 storefront_id uuid NOT NULL,
 business_id uuid NOT NULL,
 branch_id uuid NOT NULL,
 buyer_user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
 client_request_id uuid NOT NULL,
 request_hash char(64) NOT NULL,
 storefront_name text NOT NULL,
 locality text NOT NULL,
 currency_code char(3) NOT NULL,
 subtotal_minor bigint NOT NULL CHECK(subtotal_minor BETWEEN 0 AND 9007199254740991),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 state text NOT NULL DEFAULT 'REQUESTED' CHECK(state IN ('REQUESTED','ACKNOWLEDGED','DECLINED','CANCELLED')),
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL DEFAULT (now()+interval '24 hours'),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(buyer_user_id,client_request_id),
 FOREIGN KEY(business_id,branch_id,storefront_id) REFERENCES marketplace_storefronts(business_id,branch_id,id) ON DELETE RESTRICT
);
CREATE TABLE marketplace_pickup_request_lines(
 request_id uuid NOT NULL REFERENCES marketplace_pickup_requests(id) ON DELETE RESTRICT,
 public_unit_id uuid NOT NULL,
 item_name text NOT NULL,
 unit_label text NOT NULL,
 quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 99),
 unit_price_minor bigint NOT NULL CHECK(unit_price_minor BETWEEN 0 AND 9007199254740991),
 line_total_minor bigint NOT NULL CHECK(line_total_minor BETWEEN 0 AND 9007199254740991 AND line_total_minor=quantity*unit_price_minor),
 PRIMARY KEY(request_id,public_unit_id)
);
CREATE TABLE marketplace_pickup_request_events(
 request_id uuid NOT NULL REFERENCES marketplace_pickup_requests(id) ON DELETE RESTRICT,
 revision integer NOT NULL CHECK(revision>0),
 actor_user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
 state text NOT NULL CHECK(state IN ('REQUESTED','ACKNOWLEDGED','DECLINED','CANCELLED')),
 occurred_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(request_id,revision)
);
CREATE INDEX marketplace_pickup_buyer ON marketplace_pickup_requests(buyer_user_id,created_at DESC,id);
CREATE INDEX marketplace_pickup_inbox ON marketplace_pickup_requests(business_id,branch_id,state,created_at DESC,id);
COMMIT;
