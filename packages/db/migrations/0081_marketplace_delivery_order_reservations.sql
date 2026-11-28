BEGIN;
-- Separate delivery intent from non-binding quotes and pickup requests. No sale,
-- payment, dispatch, tax confirmation or inventory movement is implied.
CREATE UNIQUE INDEX marketplace_delivery_quote_order_scope ON marketplace_delivery_quote_requests(business_id,branch_id,id,buyer_user_id);
CREATE TABLE marketplace_delivery_order_requests(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 business_id uuid NOT NULL,branch_id uuid NOT NULL,quote_id uuid NOT NULL UNIQUE,buyer_user_id uuid NOT NULL,
 quote_revision integer NOT NULL CHECK(quote_revision>0),
 client_request_id uuid NOT NULL,
 currency_code char(3) NOT NULL CHECK(currency_code ~ '^[A-Z]{3}$'),
 listed_subtotal_minor bigint NOT NULL CHECK(listed_subtotal_minor BETWEEN 0 AND 9007199254740991),
 delivery_minor bigint NOT NULL CHECK(delivery_minor BETWEEN 0 AND 9007199254740991),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 state text NOT NULL DEFAULT 'REQUESTED' CHECK(state IN ('REQUESTED','CANCELLED','DECLINED')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(listed_subtotal_minor+delivery_minor<=9007199254740991),
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '30 minutes'),
 UNIQUE(buyer_user_id,client_request_id),UNIQUE(business_id,branch_id,id),
 FOREIGN KEY(business_id,branch_id,quote_id,buyer_user_id) REFERENCES marketplace_delivery_quote_requests(business_id,branch_id,id,buyer_user_id) ON DELETE RESTRICT
);
CREATE TABLE marketplace_delivery_order_holds(
 order_id uuid NOT NULL,business_id uuid NOT NULL,branch_id uuid NOT NULL,
 item_id uuid NOT NULL,stock_unit_code text NOT NULL,
 quantity numeric(24,8) NOT NULL CHECK(quantity>0),
 PRIMARY KEY(order_id,item_id,stock_unit_code),
 FOREIGN KEY(business_id,branch_id,order_id) REFERENCES marketplace_delivery_order_requests(business_id,branch_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(business_id,item_id) REFERENCES catalog_items(business_id,id) ON DELETE RESTRICT
);
CREATE TABLE marketplace_delivery_order_recipe_outputs(
 order_id uuid NOT NULL,business_id uuid NOT NULL,branch_id uuid NOT NULL,output_item_id uuid NOT NULL,
 PRIMARY KEY(order_id,output_item_id),
 FOREIGN KEY(business_id,branch_id,order_id) REFERENCES marketplace_delivery_order_requests(business_id,branch_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(business_id,output_item_id) REFERENCES catalog_items(business_id,id) ON DELETE RESTRICT
);
CREATE TABLE marketplace_delivery_order_events(
 order_id uuid NOT NULL REFERENCES marketplace_delivery_order_requests(id) ON DELETE RESTRICT,
 revision integer NOT NULL CHECK(revision>0),
 actor_user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
 state text NOT NULL CHECK(state IN ('REQUESTED','CANCELLED','DECLINED')),
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(order_id,revision)
);
CREATE INDEX marketplace_delivery_order_buyer ON marketplace_delivery_order_requests(buyer_user_id,created_at DESC,id);
CREATE INDEX marketplace_delivery_order_inbox ON marketplace_delivery_order_requests(business_id,branch_id,state,created_at DESC,id);
CREATE INDEX marketplace_delivery_order_hold_scope ON marketplace_delivery_order_holds(business_id,branch_id,item_id,stock_unit_code);
CREATE INDEX marketplace_delivery_order_recipe_scope ON marketplace_delivery_order_recipe_outputs(business_id,output_item_id);
CREATE FUNCTION marketplace_delivery_order_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Delivery order request evidence is immutable' USING ERRCODE='23514'; END IF;
 IF TG_OP='INSERT' THEN
  PERFORM id FROM marketplace_delivery_quote_requests WHERE id=NEW.quote_id FOR UPDATE;
  IF NEW.revision<>1 OR NEW.state<>'REQUESTED' OR NOT EXISTS(SELECT 1 FROM marketplace_delivery_quote_requests q WHERE q.id=NEW.quote_id AND q.business_id=NEW.business_id AND q.branch_id=NEW.branch_id AND q.buyer_user_id=NEW.buyer_user_id AND q.revision=NEW.quote_revision AND q.state='QUOTED' AND q.expires_at>clock_timestamp() AND NEW.expires_at<=q.expires_at AND q.currency_code=NEW.currency_code AND q.listed_subtotal_minor=NEW.listed_subtotal_minor AND q.delivery_minor=NEW.delivery_minor) THEN
   RAISE EXCEPTION 'Delivery order requires current accepted estimate' USING ERRCODE='23514';
  END IF;
 ELSE
  IF (to_jsonb(NEW)-ARRAY['state','revision','updated_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['state','revision','updated_at']) OR OLD.state<>'REQUESTED' OR OLD.expires_at<=clock_timestamp() OR NEW.state NOT IN ('CANCELLED','DECLINED') OR NEW.revision<>OLD.revision+1 THEN
   RAISE EXCEPTION 'Invalid delivery order transition' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER marketplace_delivery_order_guard BEFORE INSERT OR UPDATE OR DELETE ON marketplace_delivery_order_requests FOR EACH ROW EXECUTE FUNCTION marketplace_delivery_order_guard();
CREATE FUNCTION marketplace_delivery_quote_consumed_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM marketplace_delivery_order_requests WHERE quote_id=OLD.id) THEN
  RAISE EXCEPTION 'Quote already has a delivery order request' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER marketplace_delivery_quote_consumed_guard BEFORE UPDATE ON marketplace_delivery_quote_requests FOR EACH ROW EXECUTE FUNCTION marketplace_delivery_quote_consumed_guard();
-- Shared stock accounting: every existing POS/stock movement guard sees both
-- fulfillment types, including older runtime and offline replay.
CREATE OR REPLACE FUNCTION marketplace_active_stock_holds(b uuid,br uuid,i uuid,u text) RETURNS numeric LANGUAGE sql VOLATILE AS $$
 SELECT COALESCE(sum(quantity),0) FROM (
 SELECT h.quantity FROM marketplace_stock_holds h JOIN marketplace_pickup_requests r ON r.id=h.request_id
 WHERE h.business_id=b AND h.branch_id=br AND h.item_id=i AND h.stock_unit_code=u AND r.state IN ('REQUESTED','ACKNOWLEDGED') AND r.expires_at>clock_timestamp() AND r.stock_hold_expires_at>clock_timestamp()
 UNION ALL
 SELECT h.quantity FROM marketplace_delivery_order_holds h JOIN marketplace_delivery_order_requests r ON r.id=h.order_id
 WHERE h.business_id=b AND h.branch_id=br AND h.item_id=i AND h.stock_unit_code=u AND r.state='REQUESTED' AND r.expires_at>clock_timestamp()
 ) held
$$;
CREATE FUNCTION marketplace_delivery_item_held(b uuid,i uuid) RETURNS boolean LANGUAGE sql VOLATILE AS $$
 SELECT EXISTS(SELECT 1 FROM marketplace_delivery_order_holds h JOIN marketplace_delivery_order_requests r ON r.id=h.order_id WHERE h.business_id=b AND h.item_id=i AND r.state='REQUESTED' AND r.expires_at>clock_timestamp())
$$;
CREATE OR REPLACE FUNCTION marketplace_recipe_output_held(b uuid,i uuid) RETURNS boolean LANGUAGE sql VOLATILE AS $$
 SELECT EXISTS(SELECT 1 FROM marketplace_pickup_recipe_outputs o JOIN marketplace_pickup_requests r ON r.id=o.request_id
 WHERE o.business_id=b AND o.output_item_id=i AND r.state IN ('REQUESTED','ACKNOWLEDGED') AND r.expires_at>clock_timestamp() AND r.stock_hold_expires_at>clock_timestamp())
 OR EXISTS(SELECT 1 FROM marketplace_delivery_order_recipe_outputs o JOIN marketplace_delivery_order_requests r ON r.id=o.order_id WHERE o.business_id=b AND o.output_item_id=i AND r.state='REQUESTED' AND r.expires_at>clock_timestamp())
$$;
CREATE OR REPLACE FUNCTION marketplace_guard_stock_basis() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.stock_unit_code IS DISTINCT FROM OLD.stock_unit_code OR NEW.track_stock IS DISTINCT FROM OLD.track_stock OR NEW.is_active IS DISTINCT FROM OLD.is_active OR NEW.kind IS DISTINCT FROM OLD.kind)
 AND (marketplace_delivery_item_held(OLD.business_id,OLD.id) OR EXISTS(SELECT 1 FROM marketplace_stock_holds h JOIN marketplace_pickup_requests r ON r.id=h.request_id WHERE h.business_id=OLD.business_id AND h.item_id=OLD.id AND r.state IN ('REQUESTED','ACKNOWLEDGED') AND r.expires_at>clock_timestamp() AND r.stock_hold_expires_at>clock_timestamp())) THEN
  RAISE EXCEPTION 'Release active marketplace stock holds before changing stock basis' USING ERRCODE='23514',CONSTRAINT='marketplace_stock_basis_guard';
 END IF;
 RETURN NEW;
END $$;
-- Include kind in the stock basis trigger's column list.
DROP TRIGGER marketplace_stock_basis_guard ON catalog_items;
CREATE TRIGGER marketplace_stock_basis_guard BEFORE UPDATE OF stock_unit_code,track_stock,is_active,kind ON catalog_items FOR EACH ROW EXECUTE FUNCTION marketplace_guard_stock_basis();
CREATE OR REPLACE FUNCTION marketplace_guard_recipe_definition() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ids uuid[];b uuid;i uuid;
BEGIN
 IF TG_OP='INSERT' THEN ids:=ARRAY[NEW.output_item_id]; ELSIF TG_OP='DELETE' THEN ids:=ARRAY[OLD.output_item_id]; ELSE ids:=ARRAY[OLD.output_item_id,NEW.output_item_id]; END IF;
 FOR b,i IN SELECT business_id,id FROM catalog_items WHERE id=ANY(ids) ORDER BY id FOR UPDATE LOOP
  IF marketplace_recipe_output_held(b,i) OR marketplace_delivery_item_held(b,i) OR EXISTS(SELECT 1 FROM marketplace_stock_holds h JOIN marketplace_pickup_requests r ON r.id=h.request_id WHERE h.business_id=b AND h.item_id=i AND r.state IN ('REQUESTED','ACKNOWLEDGED') AND r.expires_at>clock_timestamp() AND r.stock_hold_expires_at>clock_timestamp()) THEN
   RAISE EXCEPTION 'Release active marketplace holds before changing recipe' USING ERRCODE='23514',CONSTRAINT='marketplace_recipe_basis_guard';
  END IF;
 END LOOP;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
CREATE FUNCTION marketplace_delivery_hold_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE available numeric; held numeric;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Delivery hold evidence is immutable' USING ERRCODE='23514'; END IF;
 PERFORM id FROM catalog_items WHERE business_id=NEW.business_id AND id=NEW.item_id AND is_active AND track_stock AND stock_unit_code=NEW.stock_unit_code FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM marketplace_delivery_order_requests r WHERE r.id=NEW.order_id AND r.business_id=NEW.business_id AND r.branch_id=NEW.branch_id AND r.state='REQUESTED' AND r.expires_at>clock_timestamp()) THEN RAISE EXCEPTION 'Invalid delivery hold scope or stock basis' USING ERRCODE='23514'; END IF;
 SELECT COALESCE(sum(quantity_delta),0) INTO available FROM inventory_movements WHERE business_id=NEW.business_id AND branch_id=NEW.branch_id AND item_id=NEW.item_id AND stock_unit_code=NEW.stock_unit_code AND location_type='AVAILABLE';
 held:=marketplace_active_stock_holds(NEW.business_id,NEW.branch_id,NEW.item_id,NEW.stock_unit_code);
 IF available-held<NEW.quantity THEN RAISE EXCEPTION 'Insufficient shared marketplace availability' USING ERRCODE='23514',CONSTRAINT='marketplace_stock_hold_guard'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER marketplace_delivery_hold_guard BEFORE INSERT OR UPDATE OR DELETE ON marketplace_delivery_order_holds FOR EACH ROW EXECUTE FUNCTION marketplace_delivery_hold_guard();
CREATE FUNCTION marketplace_delivery_recipe_record_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Delivery recipe evidence is immutable' USING ERRCODE='23514'; END IF;
 PERFORM id FROM catalog_items WHERE business_id=NEW.business_id AND id=NEW.output_item_id AND kind='PREPARED_PRODUCT' AND is_active FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM marketplace_delivery_order_requests r WHERE r.id=NEW.order_id AND r.business_id=NEW.business_id AND r.branch_id=NEW.branch_id AND r.state='REQUESTED' AND r.expires_at>clock_timestamp()) THEN RAISE EXCEPTION 'Invalid delivery recipe scope' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER marketplace_delivery_recipe_record_guard BEFORE INSERT OR UPDATE OR DELETE ON marketplace_delivery_order_recipe_outputs FOR EACH ROW EXECUTE FUNCTION marketplace_delivery_recipe_record_guard();
-- Guard the quote-line snapshot on which the accepted estimate depends.
CREATE FUNCTION marketplace_delivery_quote_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Delivery quote line evidence is immutable' USING ERRCODE='23514'; END IF;
 PERFORM id FROM marketplace_delivery_quote_requests WHERE id=NEW.request_id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM marketplace_delivery_order_requests WHERE quote_id=NEW.request_id) THEN RAISE EXCEPTION 'Accepted quote lines are sealed' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER marketplace_delivery_quote_line_guard BEFORE INSERT OR UPDATE OR DELETE ON marketplace_delivery_quote_lines FOR EACH ROW EXECUTE FUNCTION marketplace_delivery_quote_line_guard();
CREATE FUNCTION marketplace_delivery_order_event_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Delivery order audit evidence is immutable' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM marketplace_delivery_order_requests o WHERE o.id=NEW.order_id AND o.revision=NEW.revision AND o.state=NEW.state AND (o.buyer_user_id=NEW.actor_user_id AND NEW.state IN ('REQUESTED','CANCELLED') OR NEW.state='DECLINED' AND EXISTS(SELECT 1 FROM business_memberships m WHERE m.business_id=o.business_id AND m.user_id=NEW.actor_user_id AND m.status='ACTIVE' AND m.role='OWNER'))) THEN RAISE EXCEPTION 'Delivery audit does not match order state and actor' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER marketplace_delivery_order_event_guard BEFORE INSERT OR UPDATE OR DELETE ON marketplace_delivery_order_events FOR EACH ROW EXECUTE FUNCTION marketplace_delivery_order_event_guard();
CREATE FUNCTION marketplace_assert_delivery_order_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM marketplace_delivery_order_holds WHERE order_id=NEW.id) OR NOT EXISTS(SELECT 1 FROM marketplace_delivery_order_events e JOIN marketplace_delivery_order_requests o ON o.id=e.order_id WHERE o.id=NEW.id AND e.revision=o.revision AND e.state=o.state) THEN RAISE EXCEPTION 'Delivery order requires stock and audit evidence' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER marketplace_delivery_order_evidence_guard AFTER INSERT OR UPDATE ON marketplace_delivery_order_requests DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION marketplace_assert_delivery_order_evidence();
COMMIT;
