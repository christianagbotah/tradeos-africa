BEGIN;
-- Review-only attribution of service revenue. No money movement or payable.
CREATE TABLE salon_service_attribution_events (
 business_id uuid NOT NULL REFERENCES businesses(id),
 branch_id uuid NOT NULL,
 sale_line_id uuid NOT NULL REFERENCES sale_lines(id),
 sale_id uuid NOT NULL REFERENCES sales(id),
 booking_id uuid NOT NULL REFERENCES salon_bookings(id),
 staff_id uuid NOT NULL,
 actor_staff_id uuid NOT NULL,
 command_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision BETWEEN 1 AND 1000),
 rate_bps integer NOT NULL CHECK(rate_bps BETWEEN 0 AND 10000),
 reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 500),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(sale_line_id,revision),
 UNIQUE(business_id,command_id),
 FOREIGN KEY(business_id,branch_id) REFERENCES branches(business_id,id),
 FOREIGN KEY(business_id,staff_id) REFERENCES staff(business_id,id),
 FOREIGN KEY(business_id,actor_staff_id) REFERENCES staff(business_id,id)
);
CREATE INDEX salon_attribution_branch ON salon_service_attribution_events(business_id,branch_id,sale_line_id,revision DESC);
CREATE FUNCTION guard_salon_attribution() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prior integer;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Service attribution evidence is append-only'; END IF;
 PERFORM 1 FROM sale_lines l WHERE l.id=NEW.sale_line_id AND l.business_id=NEW.business_id AND l.sale_id=NEW.sale_id AND l.item_kind='SERVICE' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Attribution requires a scoped service sale line' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM sales s WHERE s.id=NEW.sale_id AND s.business_id=NEW.business_id AND s.branch_id=NEW.branch_id AND s.status IN ('COMPLETED','PARTIALLY_REFUNDED','REFUNDED') AND s.completed_at IS NOT NULL)
 OR NOT EXISTS(SELECT 1 FROM salon_bookings b WHERE b.id=NEW.booking_id AND b.business_id=NEW.business_id AND b.branch_id=NEW.branch_id AND b.staff_id=NEW.staff_id AND b.state='COMPLETED')
 THEN RAISE EXCEPTION 'Attribution requires a scoped completed appointment and posted sale' USING ERRCODE='23514'; END IF;
 SELECT COALESCE(MAX(revision),0) INTO prior FROM salon_service_attribution_events WHERE sale_line_id=NEW.sale_line_id;
 IF NEW.revision<>prior+1 THEN RAISE EXCEPTION 'Attribution revision conflict' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER salon_attribution_guard BEFORE INSERT OR UPDATE OR DELETE ON salon_service_attribution_events FOR EACH ROW EXECUTE FUNCTION guard_salon_attribution();
COMMIT;
