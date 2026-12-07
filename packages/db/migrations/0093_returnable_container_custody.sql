BEGIN;
-- Physical returnable packaging is custody evidence, not saleable stock,
-- cash, customer credit or a refundable deposit.
CREATE TABLE returnable_container_pools(
 id uuid PRIMARY KEY,business_id uuid NOT NULL REFERENCES businesses(id),branch_id uuid NOT NULL,
 code text NOT NULL CHECK(code ~ '^[A-Z0-9]+(-[A-Z0-9]+)*$' AND length(code)<=24),
 label text NOT NULL CHECK(length(trim(label)) BETWEEN 1 AND 80),
 initial_usable integer NOT NULL CHECK(initial_usable BETWEEN 0 AND 1000000),
 created_by_staff_id uuid NOT NULL,created_at timestamptz NOT NULL,
 UNIQUE(business_id,branch_id,id),UNIQUE(business_id,branch_id,code),
 FOREIGN KEY(business_id,branch_id) REFERENCES branches(business_id,id),
 FOREIGN KEY(business_id,created_by_staff_id) REFERENCES staff(business_id,id)
);
CREATE TABLE returnable_container_events(
 id uuid PRIMARY KEY,business_id uuid NOT NULL,branch_id uuid NOT NULL,pool_id uuid NOT NULL,
 customer_id uuid REFERENCES customers(id),actor_staff_id uuid NOT NULL,command_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('ISSUE','RETURN_USABLE','RETURN_DAMAGED','ADD_USABLE','RETIRE_DAMAGED')),
 quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 1000000),
 note text NOT NULL CHECK(length(trim(note)) BETWEEN 1 AND 250),occurred_at timestamptz NOT NULL,
 operating_day_id uuid REFERENCES operating_days(id),staff_shift_id uuid REFERENCES staff_shifts(id),
 UNIQUE(business_id,command_id),
 FOREIGN KEY(business_id,branch_id,pool_id) REFERENCES returnable_container_pools(business_id,branch_id,id),
 FOREIGN KEY(business_id,actor_staff_id) REFERENCES staff(business_id,id),
 CHECK((kind IN ('ISSUE','RETURN_USABLE','RETURN_DAMAGED') AND customer_id IS NOT NULL) OR (kind IN ('ADD_USABLE','RETIRE_DAMAGED') AND customer_id IS NULL)),
 CHECK(staff_shift_id IS NULL OR operating_day_id IS NOT NULL)
);
CREATE INDEX container_event_pool ON returnable_container_events(pool_id,customer_id);
CREATE INDEX container_event_branch_time ON returnable_container_events(business_id,branch_id,occurred_at DESC);
CREATE FUNCTION guard_container_pool() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Container pool identity is immutable'; END IF;
 IF NOT EXISTS(SELECT 1 FROM businesses b WHERE b.id=NEW.business_id AND b.business_type='DRINKING_SPOT') THEN RAISE EXCEPTION 'Drinking-spot pool required' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER container_pool_guard BEFORE INSERT OR UPDATE OR DELETE ON returnable_container_pools FOR EACH ROW EXECUTE FUNCTION guard_container_pool();
CREATE VIEW returnable_container_balances AS
 SELECT p.id,p.business_id,p.branch_id,p.code,p.label,p.initial_usable,
 p.initial_usable+COALESCE(SUM(CASE e.kind WHEN 'ADD_USABLE' THEN e.quantity WHEN 'RETIRE_DAMAGED' THEN -e.quantity ELSE 0 END),0) AS total_count,
 p.initial_usable+COALESCE(SUM(CASE e.kind WHEN 'ADD_USABLE' THEN e.quantity WHEN 'ISSUE' THEN -e.quantity WHEN 'RETURN_USABLE' THEN e.quantity ELSE 0 END),0) AS usable_count,
 COALESCE(SUM(CASE e.kind WHEN 'ISSUE' THEN e.quantity WHEN 'RETURN_USABLE' THEN -e.quantity WHEN 'RETURN_DAMAGED' THEN -e.quantity ELSE 0 END),0) AS outstanding_count,
 COALESCE(SUM(CASE e.kind WHEN 'RETURN_DAMAGED' THEN e.quantity WHEN 'RETIRE_DAMAGED' THEN -e.quantity ELSE 0 END),0) AS damaged_count
 FROM returnable_container_pools p LEFT JOIN returnable_container_events e ON e.pool_id=p.id GROUP BY p.id;
CREATE VIEW returnable_container_customer_balances AS
 SELECT business_id,branch_id,pool_id,customer_id,SUM(CASE kind WHEN 'ISSUE' THEN quantity ELSE -quantity END) AS outstanding_count
 FROM returnable_container_events WHERE customer_id IS NOT NULL GROUP BY business_id,branch_id,pool_id,customer_id;
CREATE FUNCTION guard_container_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE b record; held bigint;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Returnable container custody evidence is immutable'; END IF;
 PERFORM 1 FROM returnable_container_pools p WHERE p.id=NEW.pool_id AND p.business_id=NEW.business_id AND p.branch_id=NEW.branch_id AND p.created_at<=NEW.occurred_at FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Container pool unavailable' USING ERRCODE='23514'; END IF;
 IF NEW.customer_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM customers c WHERE c.id=NEW.customer_id AND c.business_id=NEW.business_id AND (NEW.kind<>'ISSUE' OR c.is_active)) THEN RAISE EXCEPTION 'Invalid container customer scope' USING ERRCODE='23514'; END IF;
 IF NEW.operating_day_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM operating_days d WHERE d.id=NEW.operating_day_id AND d.business_id=NEW.business_id AND d.branch_id=NEW.branch_id AND d.opened_at<=NEW.occurred_at AND (d.closed_at IS NULL OR NEW.occurred_at<=d.closed_at)) THEN RAISE EXCEPTION 'Invalid container operating day' USING ERRCODE='23514'; END IF;
 IF NEW.staff_shift_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM staff_shifts s WHERE s.id=NEW.staff_shift_id AND s.business_id=NEW.business_id AND s.branch_id=NEW.branch_id AND s.operating_day_id=NEW.operating_day_id AND s.staff_id=NEW.actor_staff_id AND s.opened_at<=NEW.occurred_at AND (s.closed_at IS NULL OR NEW.occurred_at<=s.closed_at)) THEN RAISE EXCEPTION 'Invalid container shift' USING ERRCODE='23514'; END IF;
 SELECT * INTO b FROM returnable_container_balances WHERE id=NEW.pool_id;
 SELECT outstanding_count INTO held FROM returnable_container_customer_balances WHERE pool_id=NEW.pool_id AND customer_id=NEW.customer_id;
 IF (NEW.kind='ISSUE' AND NEW.quantity>b.usable_count)
 OR (NEW.kind IN ('RETURN_USABLE','RETURN_DAMAGED') AND NEW.quantity>COALESCE(held,0))
 OR (NEW.kind='ADD_USABLE' AND b.total_count+NEW.quantity>1000000)
 OR (NEW.kind='RETIRE_DAMAGED' AND NEW.quantity>b.damaged_count)
 THEN RAISE EXCEPTION 'Container custody would exceed verified physical balance' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER container_event_guard BEFORE INSERT OR UPDATE OR DELETE ON returnable_container_events FOR EACH ROW EXECUTE FUNCTION guard_container_event();
COMMIT;
