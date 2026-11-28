BEGIN;
-- The original cash-collection evidence is immutable; later returns/refunds
-- change the canonical sale/payment history, not this historical collection.
CREATE FUNCTION marketplace_validate_pickup_completion() RETURNS trigger LANGUAGE plpgsql AS $$
 DECLARE matches integer;
 BEGIN
  IF TG_OP<>'INSERT' THEN
   RAISE EXCEPTION 'Pickup collection evidence is immutable' USING ERRCODE='23514',CONSTRAINT='marketplace_pickup_completion_immutable';
  END IF;
  PERFORM id FROM marketplace_pickup_requests WHERE id=NEW.request_id AND business_id=NEW.business_id AND branch_id=NEW.branch_id FOR UPDATE;
  PERFORM id FROM sales WHERE id=NEW.sale_id AND business_id=NEW.business_id AND branch_id=NEW.branch_id FOR UPDATE;
  SELECT count(*)::int INTO matches FROM marketplace_pickup_requests r JOIN sales s
   ON s.id=NEW.sale_id AND s.business_id=r.business_id AND s.branch_id=r.branch_id
   WHERE r.id=NEW.request_id AND r.business_id=NEW.business_id AND r.branch_id=NEW.branch_id
   AND r.state='COMPLETED' AND s.status='COMPLETED'
   AND r.subtotal_minor=NEW.amount_minor AND s.total_minor=NEW.amount_minor
   AND s.currency_code=r.currency_code AND s.completed_at=NEW.received_at
   AND EXISTS(SELECT 1 FROM business_memberships m WHERE m.business_id=r.business_id
    AND m.user_id=NEW.actor_user_id AND m.staff_id=s.cashier_staff_id AND m.role='OWNER' AND m.status='ACTIVE')
   AND (SELECT count(*) FROM payments p WHERE p.business_id=s.business_id AND p.branch_id=s.branch_id AND p.sale_id=s.id)=1
   AND EXISTS(SELECT 1 FROM payments p WHERE p.business_id=s.business_id AND p.branch_id=s.branch_id AND p.sale_id=s.id
    AND p.status='SUCCEEDED' AND p.method='CASH' AND p.currency_code=s.currency_code AND p.amount_minor=NEW.amount_minor);
  IF matches<>1 THEN
   RAISE EXCEPTION 'Pickup completion must match the posted cash sale' USING ERRCODE='23514',CONSTRAINT='marketplace_pickup_completion_sale_guard';
  END IF;
  RETURN NEW;
 END $$;
CREATE TRIGGER marketplace_pickup_completion_guard BEFORE INSERT OR UPDATE OR DELETE ON marketplace_pickup_completions
 FOR EACH ROW EXECUTE FUNCTION marketplace_validate_pickup_completion();
-- The API writes request state before posting the sale inside one transaction.
-- Validate the terminal state at COMMIT, not at that intermediate point.
CREATE FUNCTION marketplace_assert_pickup_completion_link() RETURNS trigger LANGUAGE plpgsql AS $$
 DECLARE completed boolean; linked boolean; due bigint; collected bigint;
 BEGIN
  SELECT state='COMPLETED',subtotal_minor INTO completed,due FROM marketplace_pickup_requests WHERE id=NEW.id;
  SELECT EXISTS(SELECT 1 FROM marketplace_pickup_completions WHERE request_id=NEW.id) INTO linked;
  SELECT amount_minor INTO collected FROM marketplace_pickup_completions WHERE request_id=NEW.id;
  IF COALESCE(completed,false)<>linked OR (linked AND due IS DISTINCT FROM collected) THEN
   RAISE EXCEPTION 'Pickup terminal state and collection evidence must agree' USING ERRCODE='23514',CONSTRAINT='marketplace_pickup_completion_link_guard';
  END IF;
  RETURN NULL;
 END $$;
CREATE CONSTRAINT TRIGGER marketplace_pickup_completion_link_guard
 AFTER INSERT OR UPDATE ON marketplace_pickup_requests
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION marketplace_assert_pickup_completion_link();
-- Verify existing historical links without reinterpreting refunded sales.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM marketplace_pickup_requests r LEFT JOIN marketplace_pickup_completions c ON c.request_id=r.id
   WHERE (r.state='COMPLETED')<>(c.request_id IS NOT NULL)
      OR (c.request_id IS NOT NULL AND r.subtotal_minor<>c.amount_minor)) THEN
  RAISE EXCEPTION 'Existing pickup completion history requires review' USING ERRCODE='23514';
 END IF;
END $$;
COMMIT;
