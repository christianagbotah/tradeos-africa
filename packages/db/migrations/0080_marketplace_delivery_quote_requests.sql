BEGIN;
-- Non-binding delivery price enquiries, never orders, stock holds or payment authority.
CREATE TABLE marketplace_delivery_quote_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 business_id uuid NOT NULL, branch_id uuid NOT NULL, storefront_id uuid NOT NULL,
 buyer_user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
 client_request_id uuid NOT NULL, request_hash char(64) NOT NULL CHECK(request_hash ~ '^[0-9a-f]{64}$'),
 storefront_name text NOT NULL, destination_locality text NOT NULL CHECK(length(trim(destination_locality)) BETWEEN 2 AND 80),
 currency_code char(3) NOT NULL CHECK(currency_code ~ '^[A-Z]{3}$'),
 listed_subtotal_minor bigint NOT NULL CHECK(listed_subtotal_minor BETWEEN 0 AND 9007199254740991),
 delivery_minor bigint CHECK(delivery_minor BETWEEN 0 AND 9007199254740991),
 revision integer NOT NULL DEFAULT 1 CHECK(revision BETWEEN 1 AND 2147483647),
 state text NOT NULL DEFAULT 'REQUESTED' CHECK(state IN ('REQUESTED','QUOTED','DECLINED','CANCELLED')),
 created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL DEFAULT (now()+interval '24 hours'), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(buyer_user_id,client_request_id),
 FOREIGN KEY(business_id,branch_id,storefront_id) REFERENCES marketplace_storefronts(business_id,branch_id,id) ON DELETE RESTRICT,
 CHECK((state='QUOTED')=(delivery_minor IS NOT NULL)),
 CHECK(delivery_minor IS NULL OR listed_subtotal_minor+delivery_minor<=9007199254740991),
 CHECK(expires_at>created_at)
);
CREATE TABLE marketplace_delivery_quote_lines(
 request_id uuid NOT NULL REFERENCES marketplace_delivery_quote_requests(id) ON DELETE RESTRICT,
 public_unit_id uuid NOT NULL, item_name text NOT NULL, unit_label text NOT NULL,
 quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 99),
 unit_price_minor bigint NOT NULL CHECK(unit_price_minor BETWEEN 0 AND 9007199254740991),
 line_total_minor bigint NOT NULL CHECK(line_total_minor BETWEEN 0 AND 9007199254740991 AND line_total_minor=quantity*unit_price_minor),
 PRIMARY KEY(request_id,public_unit_id)
);
CREATE TABLE marketplace_delivery_quote_events(
 request_id uuid NOT NULL REFERENCES marketplace_delivery_quote_requests(id) ON DELETE RESTRICT,
 revision integer NOT NULL CHECK(revision>0),
 actor_user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
 state text NOT NULL CHECK(state IN ('REQUESTED','QUOTED','DECLINED','CANCELLED')),
 delivery_minor bigint CHECK(delivery_minor BETWEEN 0 AND 9007199254740991),
 occurred_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(request_id,revision),
 CHECK((state='QUOTED')=(delivery_minor IS NOT NULL))
);
CREATE INDEX marketplace_delivery_quote_buyer ON marketplace_delivery_quote_requests(buyer_user_id,created_at DESC,id);
CREATE INDEX marketplace_delivery_quote_inbox ON marketplace_delivery_quote_requests(business_id,branch_id,created_at DESC,id);
CREATE FUNCTION marketplace_delivery_quote_identity_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.id,NEW.business_id,NEW.branch_id,NEW.storefront_id,NEW.buyer_user_id,NEW.client_request_id,NEW.request_hash,NEW.storefront_name,NEW.destination_locality,NEW.currency_code,NEW.listed_subtotal_minor,NEW.created_at,NEW.expires_at) IS DISTINCT FROM (OLD.id,OLD.business_id,OLD.branch_id,OLD.storefront_id,OLD.buyer_user_id,OLD.client_request_id,OLD.request_hash,OLD.storefront_name,OLD.destination_locality,OLD.currency_code,OLD.listed_subtotal_minor,OLD.created_at,OLD.expires_at) THEN
  RAISE EXCEPTION 'Delivery quote identity and snapshot are immutable' USING ERRCODE='23514';
 END IF;
 IF NEW.revision<>OLD.revision+1 OR NOT ((OLD.state='REQUESTED' AND NEW.state IN ('QUOTED','DECLINED','CANCELLED')) OR (OLD.state='QUOTED' AND NEW.state='CANCELLED')) THEN
  RAISE EXCEPTION 'Invalid delivery quote transition' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER marketplace_delivery_quote_identity_guard BEFORE UPDATE ON marketplace_delivery_quote_requests FOR EACH ROW EXECUTE FUNCTION marketplace_delivery_quote_identity_guard();
COMMIT;
