BEGIN;
-- Internal customer holds share the same availability guard as marketplace
-- holds. No sale, cash or liability is created until a real pickup is posted.
CREATE TABLE customer_stock_reservations(
 id uuid PRIMARY KEY,business_id uuid NOT NULL REFERENCES businesses(id),branch_id uuid NOT NULL,
 customer_id uuid NOT NULL REFERENCES customers(id),item_id uuid NOT NULL,stock_unit_code text NOT NULL,
 quantity numeric(24,8) NOT NULL CHECK(quantity>0 AND quantity<=90071992),
 quoted_unit_minor bigint NOT NULL CHECK(quoted_unit_minor BETWEEN 1 AND 9007199254740991),
 currency_code char(3) NOT NULL,actor_staff_id uuid NOT NULL,note text NOT NULL CHECK(length(trim(note)) BETWEEN 1 AND 250),
 created_at timestamptz NOT NULL,
 UNIQUE(business_id,branch_id,id),
 FOREIGN KEY(business_id,branch_id) REFERENCES branches(business_id,id),
 FOREIGN KEY(business_id,item_id) REFERENCES catalog_items(business_id,id),
 FOREIGN KEY(business_id,actor_staff_id) REFERENCES staff(business_id,id)
);
CREATE TABLE customer_stock_reservation_events(
 id uuid PRIMARY KEY,business_id uuid NOT NULL,branch_id uuid NOT NULL,reservation_id uuid NOT NULL,
 command_id uuid NOT NULL,actor_staff_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('PICKUP','CANCEL')),quantity numeric(24,8) NOT NULL CHECK(quantity>0),
 expected_unit_minor bigint, payment_method text, note text NOT NULL CHECK(length(trim(note)) BETWEEN 1 AND 250),
 occurred_at timestamptz NOT NULL,
 UNIQUE(business_id,command_id),
 FOREIGN KEY(business_id,branch_id,reservation_id) REFERENCES customer_stock_reservations(business_id,branch_id,id),
 FOREIGN KEY(business_id,actor_staff_id) REFERENCES staff(business_id,id),
 CHECK((kind='CANCEL' AND expected_unit_minor IS NULL AND payment_method IS NULL)
 OR (kind='PICKUP' AND expected_unit_minor IS NOT NULL AND expected_unit_minor BETWEEN 1 AND 9007199254740991 AND payment_method IS NOT NULL AND payment_method IN ('CASH','CUSTOMER_CREDIT')))
);
CREATE INDEX customer_reservations_stock_scope ON customer_stock_reservations(business_id,branch_id,item_id,stock_unit_code);
CREATE INDEX customer_reservation_event_order ON customer_stock_reservation_events(reservation_id,occurred_at);
CREATE VIEW customer_stock_reservation_balances AS
 SELECT r.*,r.quantity-COALESCE(sum(e.quantity),0) AS remaining_quantity,
 COALESCE(sum(e.quantity) FILTER(WHERE e.kind='PICKUP'),0) AS picked_quantity,
 COALESCE(sum(e.quantity) FILTER(WHERE e.kind='CANCEL'),0) AS cancelled_quantity
 FROM customer_stock_reservations r LEFT JOIN customer_stock_reservation_events e ON e.reservation_id=r.id GROUP BY r.id;
CREATE OR REPLACE FUNCTION marketplace_active_stock_holds(b uuid,br uuid,i uuid,u text) RETURNS numeric LANGUAGE sql VOLATILE AS $$
 SELECT COALESCE(sum(quantity),0) FROM (
 SELECT h.quantity FROM marketplace_stock_holds h JOIN marketplace_pickup_requests r ON r.id=h.request_id
 WHERE h.business_id=b AND h.branch_id=br AND h.item_id=i AND h.stock_unit_code=u AND r.state IN ('REQUESTED','ACKNOWLEDGED') AND r.expires_at>clock_timestamp() AND r.stock_hold_expires_at>clock_timestamp()
 UNION ALL
 SELECT h.quantity FROM marketplace_delivery_order_holds h JOIN marketplace_delivery_order_requests r ON r.id=h.order_id
 WHERE h.business_id=b AND h.branch_id=br AND h.item_id=i AND h.stock_unit_code=u AND r.state='REQUESTED' AND r.expires_at>clock_timestamp()
 UNION ALL
 SELECT r.remaining_quantity AS quantity FROM customer_stock_reservation_balances r
 WHERE r.business_id=b AND r.branch_id=br AND r.item_id=i AND r.stock_unit_code=u AND r.remaining_quantity>0
 ) held
$$;
CREATE FUNCTION guard_customer_stock_basis() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.stock_unit_code IS DISTINCT FROM OLD.stock_unit_code OR NEW.track_stock IS DISTINCT FROM OLD.track_stock OR NEW.is_active IS DISTINCT FROM OLD.is_active OR NEW.kind IS DISTINCT FROM OLD.kind)
 AND EXISTS(SELECT 1 FROM customer_stock_reservation_balances r WHERE r.business_id=OLD.business_id AND r.item_id=OLD.id AND r.remaining_quantity>0)
 THEN RAISE EXCEPTION 'Release customer stock reservations before changing stock basis' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER customer_stock_basis_guard BEFORE UPDATE OF stock_unit_code,track_stock,is_active,kind ON catalog_items FOR EACH ROW EXECUTE FUNCTION guard_customer_stock_basis();
CREATE FUNCTION guard_customer_stock_reservation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE available numeric;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Customer reservation identity is immutable'; END IF;
 IF NOT EXISTS(SELECT 1 FROM customers c JOIN businesses b ON b.id=c.business_id WHERE c.id=NEW.customer_id AND c.business_id=NEW.business_id AND c.is_active AND b.currency_code=NEW.currency_code)
 THEN RAISE EXCEPTION 'Invalid customer reservation scope' USING ERRCODE='23514'; END IF;
 PERFORM 1 FROM catalog_items i JOIN catalog_item_units u ON u.item_id=i.id AND u.business_id=i.business_id AND u.unit_code=i.stock_unit_code
 WHERE i.id=NEW.item_id AND i.business_id=NEW.business_id AND i.is_active AND i.track_stock AND i.kind='PRODUCT' AND i.stock_unit_code=NEW.stock_unit_code AND u.can_sell FOR UPDATE OF i;
 IF NOT FOUND THEN RAISE EXCEPTION 'Tracked sellable base unit required' USING ERRCODE='23514'; END IF;
 SELECT COALESCE(sum(quantity_delta),0)-marketplace_active_stock_holds(NEW.business_id,NEW.branch_id,NEW.item_id,NEW.stock_unit_code) INTO available
 FROM inventory_movements WHERE business_id=NEW.business_id AND branch_id=NEW.branch_id AND item_id=NEW.item_id AND stock_unit_code=NEW.stock_unit_code AND location_type='AVAILABLE';
 IF available<NEW.quantity THEN RAISE EXCEPTION 'Insufficient unreserved physical stock' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER customer_stock_reservation_guard BEFORE INSERT OR UPDATE OR DELETE ON customer_stock_reservations FOR EACH ROW EXECUTE FUNCTION guard_customer_stock_reservation();
CREATE FUNCTION guard_customer_stock_reservation_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r record; remaining numeric;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Customer pickup evidence is immutable'; END IF;
 SELECT * INTO r FROM customer_stock_reservations WHERE id=NEW.reservation_id AND business_id=NEW.business_id AND branch_id=NEW.branch_id FOR UPDATE;
 IF NOT FOUND OR NEW.occurred_at<r.created_at THEN RAISE EXCEPTION 'Reservation unavailable' USING ERRCODE='23514'; END IF;
 PERFORM 1 FROM catalog_items WHERE id=r.item_id AND business_id=r.business_id FOR UPDATE;
 SELECT remaining_quantity INTO remaining FROM customer_stock_reservation_balances WHERE id=r.id;
 IF remaining<NEW.quantity OR (NEW.kind='CANCEL' AND remaining<>NEW.quantity) THEN RAISE EXCEPTION 'Pickup exceeds held quantity' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER customer_stock_reservation_event_guard BEFORE INSERT OR UPDATE OR DELETE ON customer_stock_reservation_events FOR EACH ROW EXECUTE FUNCTION guard_customer_stock_reservation_event();
-- Releasing the picked quantity and posting its canonical sale must succeed
-- together. A failure rolls back both, leaving the original hold intact.
CREATE FUNCTION verify_customer_pickup_sale() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r record; sold record; expected bigint;
BEGIN
 IF NEW.kind='CANCEL' THEN RETURN NEW; END IF;
 SELECT * INTO r FROM customer_stock_reservations WHERE id=NEW.reservation_id;
 expected:=round(NEW.quantity*NEW.expected_unit_minor)::bigint;
 SELECT * INTO sold FROM sales s WHERE s.business_id=r.business_id AND s.branch_id=r.branch_id AND s.customer_id=r.customer_id
 AND s.cashier_staff_id=NEW.actor_staff_id AND s.client_mutation_id='customer-pickup:'||NEW.command_id
 AND s.currency_code=r.currency_code AND s.status='COMPLETED' AND s.completed_at=NEW.occurred_at AND s.total_minor=expected;
 IF NOT FOUND OR expected<=0
 OR (SELECT count(*) FROM sale_lines WHERE sale_id=sold.id)<>1
 OR NOT EXISTS(SELECT 1 FROM sale_lines l WHERE l.sale_id=sold.id AND l.business_id=r.business_id AND l.item_id=r.item_id AND l.stock_quantity=NEW.quantity AND l.quantity=NEW.quantity AND l.stock_unit_code=r.stock_unit_code AND l.sale_unit_code=r.stock_unit_code AND l.unit_net_minor=NEW.expected_unit_minor AND l.line_total_minor=expected)
 OR (SELECT count(*) FROM payments WHERE sale_id=sold.id)<>1
 OR NOT EXISTS(SELECT 1 FROM payments p WHERE p.sale_id=sold.id AND p.business_id=r.business_id AND p.branch_id=r.branch_id AND p.method=NEW.payment_method AND p.amount_minor=expected AND p.status='SUCCEEDED')
 THEN RAISE EXCEPTION 'Partial pickup requires matching canonical posted sale' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE CONSTRAINT TRIGGER customer_pickup_sale_required AFTER INSERT ON customer_stock_reservation_events DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION verify_customer_pickup_sale();
COMMIT;
