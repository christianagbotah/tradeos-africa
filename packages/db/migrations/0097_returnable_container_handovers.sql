BEGIN;
-- A handover is a physical count checkpoint, never an inventory adjustment.
CREATE TABLE returnable_container_handovers(
 id uuid PRIMARY KEY,business_id uuid NOT NULL,branch_id uuid NOT NULL,pool_id uuid NOT NULL,
 staff_shift_id uuid NOT NULL REFERENCES staff_shifts(id),operating_day_id uuid NOT NULL REFERENCES operating_days(id),
 actor_staff_id uuid NOT NULL,command_id uuid NOT NULL,
 expected_usable integer NOT NULL CHECK(expected_usable BETWEEN 0 AND 1000000),
 expected_damaged integer NOT NULL CHECK(expected_damaged BETWEEN 0 AND 1000000),
 customer_outstanding integer NOT NULL CHECK(customer_outstanding BETWEEN 0 AND 1000000),
 counted_usable integer NOT NULL CHECK(counted_usable BETWEEN 0 AND 1000000),
 counted_damaged integer NOT NULL CHECK(counted_damaged BETWEEN 0 AND 1000000),
 note text NOT NULL CHECK(length(trim(note)) BETWEEN 1 AND 250),
 occurred_at timestamptz NOT NULL,
 UNIQUE(business_id,command_id),UNIQUE(staff_shift_id,pool_id),
 FOREIGN KEY(business_id,branch_id,pool_id) REFERENCES returnable_container_pools(business_id,branch_id,id),
 FOREIGN KEY(business_id,actor_staff_id) REFERENCES staff(business_id,id),
 CHECK(expected_usable+expected_damaged+customer_outstanding<=1000000),
 CHECK(counted_usable+counted_damaged<=1000000)
);
CREATE INDEX container_handover_scope ON returnable_container_handovers(business_id,branch_id,occurred_at DESC);
CREATE FUNCTION guard_container_handover() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE b record;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Container handover evidence is immutable'; END IF;
 PERFORM 1 FROM returnable_container_pools WHERE id=NEW.pool_id AND business_id=NEW.business_id AND branch_id=NEW.branch_id AND created_at<=NEW.occurred_at FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Container pool unavailable' USING ERRCODE='23514'; END IF;
 PERFORM 1 FROM staff_shifts s JOIN operating_days d ON d.id=s.operating_day_id AND d.business_id=s.business_id AND d.branch_id=s.branch_id
 WHERE s.id=NEW.staff_shift_id AND s.business_id=NEW.business_id AND s.branch_id=NEW.branch_id AND s.operating_day_id=NEW.operating_day_id
 AND s.staff_id=NEW.actor_staff_id AND s.status='OPEN' AND d.status='OPEN' AND s.opened_at<=NEW.occurred_at AND d.opened_at<=NEW.occurred_at FOR SHARE OF s,d;
 IF NOT FOUND THEN RAISE EXCEPTION 'Own active shift required for physical handover' USING ERRCODE='23514'; END IF;
 SELECT * INTO b FROM returnable_container_balances WHERE id=NEW.pool_id;
 IF b.usable_count<>NEW.expected_usable OR b.damaged_count<>NEW.expected_damaged OR b.outstanding_count<>NEW.customer_outstanding
 THEN RAISE EXCEPTION 'Container counts changed; recount before handover' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER container_handover_guard BEFORE INSERT OR UPDATE OR DELETE ON returnable_container_handovers FOR EACH ROW EXECUTE FUNCTION guard_container_handover();
COMMIT;
