BEGIN;
-- Refund authorization is distinct from recording physical handover.
ALTER TABLE cashbook_entries DROP CONSTRAINT cashbook_entries_entry_type_check;
ALTER TABLE cashbook_entries ADD CHECK(entry_type IN ('SALE_RECEIPT','CUSTOMER_PAYMENT','PURCHASE_PAYMENT','SUPPLIER_PAYMENT','SALE_REFUND','PURCHASE_RETURN_RECOVERY','EXPENSE','OPENING_BALANCE','ADJUSTMENT','OWNER_INJECTION','OWNER_WITHDRAWAL','TRANSFER_OUT','TRANSFER_IN','CUSTOMER_ADVANCE_RECEIPT','CUSTOMER_ADVANCE_REFUND'));
CREATE TABLE customer_advance_refund_requests(
 id uuid PRIMARY KEY,business_id uuid NOT NULL REFERENCES businesses(id),branch_id uuid NOT NULL,
 customer_id uuid NOT NULL REFERENCES customers(id),requester_staff_id uuid NOT NULL,money_account_id uuid NOT NULL,
 command_id uuid NOT NULL,currency_code char(3) NOT NULL,
 amount_minor bigint NOT NULL CHECK(amount_minor BETWEEN 1 AND 9007199254740991),
 note text NOT NULL CHECK(length(trim(note)) BETWEEN 1 AND 500),
 expected_advance_revision integer NOT NULL CHECK(expected_advance_revision BETWEEN 1 AND 9999),
 requested_at timestamptz NOT NULL,
 UNIQUE(business_id,command_id),
 FOREIGN KEY(business_id,branch_id) REFERENCES branches(business_id,id),
 FOREIGN KEY(business_id,requester_staff_id) REFERENCES staff(business_id,id),
 FOREIGN KEY(business_id,money_account_id) REFERENCES money_accounts(business_id,id)
);
CREATE TABLE customer_advance_refund_events(
 id uuid PRIMARY KEY,business_id uuid NOT NULL REFERENCES businesses(id),refund_id uuid NOT NULL REFERENCES customer_advance_refund_requests(id),
 actor_staff_id uuid NOT NULL,command_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision BETWEEN 1 AND 2),
 action text NOT NULL CHECK(action IN ('APPROVE','REJECT','CANCEL','PAY')),
 note text NOT NULL CHECK(length(trim(note)) BETWEEN 1 AND 500),occurred_at timestamptz NOT NULL,
 UNIQUE(refund_id,revision),UNIQUE(business_id,command_id),
 FOREIGN KEY(business_id,actor_staff_id) REFERENCES staff(business_id,id)
);
CREATE TABLE customer_advance_refund_payments(
 id uuid PRIMARY KEY,refund_id uuid NOT NULL UNIQUE REFERENCES customer_advance_refund_requests(id),
 business_id uuid NOT NULL REFERENCES businesses(id),branch_id uuid NOT NULL,customer_id uuid NOT NULL REFERENCES customers(id),
 actor_staff_id uuid NOT NULL,money_account_id uuid NOT NULL,command_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision BETWEEN 1 AND 10000),
 amount_minor bigint NOT NULL CHECK(amount_minor BETWEEN 1 AND 9007199254740991),
 balance_after_minor bigint NOT NULL CHECK(balance_after_minor BETWEEN 0 AND 9007199254740991),
 currency_code char(3) NOT NULL,note text NOT NULL CHECK(length(trim(note)) BETWEEN 1 AND 500),occurred_at timestamptz NOT NULL,
 UNIQUE(business_id,command_id),UNIQUE(business_id,branch_id,customer_id,currency_code,revision),
 FOREIGN KEY(business_id,branch_id) REFERENCES branches(business_id,id),
 FOREIGN KEY(business_id,actor_staff_id) REFERENCES staff(business_id,id),
 FOREIGN KEY(business_id,money_account_id) REFERENCES money_accounts(business_id,id)
);
CREATE INDEX customer_advance_refunds_scope ON customer_advance_refund_requests(business_id,branch_id,customer_id,currency_code);
CREATE INDEX customer_advance_refund_period ON customer_advance_refund_payments(business_id,branch_id,occurred_at);
CREATE VIEW customer_advance_refund_status AS
 SELECT r.*,COALESCE(e.revision,0) AS revision,COALESCE(e.action,'REQUESTED') AS state,e.actor_staff_id AS last_actor_staff_id
 FROM customer_advance_refund_requests r LEFT JOIN LATERAL
 (SELECT revision,action,actor_staff_id FROM customer_advance_refund_events WHERE refund_id=r.id ORDER BY revision DESC LIMIT 1) e ON true;
CREATE OR REPLACE VIEW customer_advance_movements AS
 SELECT id,business_id,branch_id,customer_id,actor_staff_id,command_id,revision,amount_minor,balance_after_minor,currency_code,note,occurred_at,'RECEIVE'::text AS kind,money_account_id,NULL::uuid AS sale_id,NULL::uuid AS obligation_id FROM customer_advance_receipts
 UNION ALL
 SELECT id,business_id,branch_id,customer_id,actor_staff_id,command_id,revision,amount_minor,balance_after_minor,currency_code,note,occurred_at,'ALLOCATE_TO_POSTED_SALE',NULL::uuid,sale_id,obligation_id FROM customer_advance_allocations
 UNION ALL
 SELECT id,business_id,branch_id,customer_id,actor_staff_id,command_id,revision,amount_minor,balance_after_minor,currency_code,note,occurred_at,'REFUND_UNUSED',money_account_id,NULL::uuid,NULL::uuid FROM customer_advance_refund_payments;
CREATE FUNCTION advance_refund_reserved(bid uuid,brid uuid,cid uuid,cc char(3)) RETURNS bigint LANGUAGE sql VOLATILE AS $$
 SELECT COALESCE(SUM(amount_minor),0)::bigint FROM customer_advance_refund_status WHERE business_id=bid AND branch_id=brid AND customer_id=cid AND currency_code=cc AND state IN ('REQUESTED','APPROVE')
$$;
CREATE FUNCTION guard_advance_refund_request() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE rev integer; bal bigint;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Refund request identity is immutable'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('advance-command:'||NEW.business_id||':'||NEW.command_id,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('customer-advance:'||NEW.business_id||':'||NEW.branch_id||':'||NEW.customer_id||':'||NEW.currency_code,0));
 IF NOT EXISTS(SELECT 1 FROM customers c WHERE c.id=NEW.customer_id AND c.business_id=NEW.business_id AND c.is_active)
 OR NOT EXISTS(SELECT 1 FROM money_accounts a WHERE a.id=NEW.money_account_id AND a.business_id=NEW.business_id AND a.active AND a.method='CASH' AND a.currency_code=NEW.currency_code AND (a.branch_id IS NULL OR a.branch_id=NEW.branch_id))
 THEN RAISE EXCEPTION 'Invalid refund request scope' USING ERRCODE='23514'; END IF;
 SELECT revision,balance_after_minor INTO rev,bal FROM customer_advance_movements WHERE business_id=NEW.business_id AND branch_id=NEW.branch_id AND customer_id=NEW.customer_id AND currency_code=NEW.currency_code ORDER BY revision DESC LIMIT 1;
 IF NEW.expected_advance_revision<>COALESCE(rev,0) OR advance_refund_reserved(NEW.business_id,NEW.branch_id,NEW.customer_id,NEW.currency_code)>0 OR NEW.amount_minor>COALESCE(bal,0)
 THEN RAISE EXCEPTION 'Advance refund exceeds unreserved liability or revision changed' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER advance_refund_request_guard BEFORE INSERT OR UPDATE OR DELETE ON customer_advance_refund_requests FOR EACH ROW EXECUTE FUNCTION guard_advance_refund_request();
-- Refund reservations prevent later allocations from consuming approved or
-- pending refunds. This trigger runs before the allocation guard/decrement.
CREATE FUNCTION guard_advance_reserved_allocation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE bal bigint;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('advance-command:'||NEW.business_id||':'||NEW.command_id,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('customer-advance:'||NEW.business_id||':'||NEW.branch_id||':'||NEW.customer_id||':'||NEW.currency_code,0));
 SELECT balance_after_minor INTO bal FROM customer_advance_movements WHERE business_id=NEW.business_id AND branch_id=NEW.branch_id AND customer_id=NEW.customer_id AND currency_code=NEW.currency_code ORDER BY revision DESC LIMIT 1;
 IF NEW.amount_minor>COALESCE(bal,0)-advance_refund_reserved(NEW.business_id,NEW.branch_id,NEW.customer_id,NEW.currency_code) THEN RAISE EXCEPTION 'Advance funds reserved for refund' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER advance_00_reserved_allocation BEFORE INSERT ON customer_advance_allocations FOR EACH ROW EXECUTE FUNCTION guard_advance_reserved_allocation();
CREATE FUNCTION guard_advance_refund_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r record;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Refund decision history is immutable'; END IF;
 SELECT * INTO r FROM customer_advance_refund_status WHERE id=NEW.refund_id AND business_id=NEW.business_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Refund request not found' USING ERRCODE='23514'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('customer-advance:'||r.business_id||':'||r.branch_id||':'||r.customer_id||':'||r.currency_code,0));
 SELECT * INTO r FROM customer_advance_refund_status WHERE id=NEW.refund_id AND business_id=NEW.business_id;
 IF NEW.revision<>r.revision+1 OR NOT(
  (r.state='REQUESTED' AND NEW.action IN ('APPROVE','REJECT') AND NEW.actor_staff_id<>r.requester_staff_id)
  OR (r.state='APPROVE' AND NEW.action='REJECT' AND NEW.actor_staff_id<>r.requester_staff_id)
  OR (r.state IN ('REQUESTED','APPROVE') AND NEW.action='CANCEL' AND NEW.actor_staff_id=r.requester_staff_id)
  OR (r.state='APPROVE' AND NEW.action='PAY' AND NEW.actor_staff_id<>r.last_actor_staff_id
   AND EXISTS(SELECT 1 FROM customer_advance_refund_payments p WHERE p.refund_id=r.id AND p.command_id=NEW.command_id AND p.actor_staff_id=NEW.actor_staff_id AND p.occurred_at=NEW.occurred_at))
 ) THEN RAISE EXCEPTION 'Invalid or non-independent refund decision' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER advance_refund_event_guard BEFORE INSERT OR UPDATE OR DELETE ON customer_advance_refund_events FOR EACH ROW EXECUTE FUNCTION guard_advance_refund_event();
CREATE FUNCTION guard_advance_refund_payment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r record; rev integer; bal bigint;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Refund payment evidence is immutable'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('advance-command:'||NEW.business_id||':'||NEW.command_id,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('customer-advance:'||NEW.business_id||':'||NEW.branch_id||':'||NEW.customer_id||':'||NEW.currency_code,0));
 SELECT * INTO r FROM customer_advance_refund_status WHERE id=NEW.refund_id AND business_id=NEW.business_id AND branch_id=NEW.branch_id AND customer_id=NEW.customer_id AND currency_code=NEW.currency_code;
 IF NOT FOUND OR r.state<>'APPROVE' OR r.last_actor_staff_id=NEW.actor_staff_id OR r.money_account_id<>NEW.money_account_id OR r.amount_minor<>NEW.amount_minor
 OR EXISTS(SELECT 1 FROM customer_advance_receipts WHERE business_id=NEW.business_id AND command_id=NEW.command_id)
 OR EXISTS(SELECT 1 FROM customer_advance_allocations WHERE business_id=NEW.business_id AND command_id=NEW.command_id)
 THEN RAISE EXCEPTION 'Approved independent refund required' USING ERRCODE='23514'; END IF;
 SELECT revision,balance_after_minor INTO rev,bal FROM customer_advance_movements WHERE business_id=NEW.business_id AND branch_id=NEW.branch_id AND customer_id=NEW.customer_id AND currency_code=NEW.currency_code ORDER BY revision DESC LIMIT 1;
 IF NEW.revision<>COALESCE(rev,0)+1 OR NEW.balance_after_minor<>COALESCE(bal,0)-NEW.amount_minor THEN RAISE EXCEPTION 'Refund liability revision conflict' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER advance_refund_payment_guard BEFORE INSERT OR UPDATE OR DELETE ON customer_advance_refund_payments FOR EACH ROW EXECUTE FUNCTION guard_advance_refund_payment();
CREATE UNIQUE INDEX advance_refund_cashbook_once ON cashbook_entries(source_id) WHERE source_type='CUSTOMER_ADVANCE_REFUND';
CREATE FUNCTION verify_advance_refund_payment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM customer_advance_refund_events e WHERE e.refund_id=NEW.refund_id AND e.command_id=NEW.command_id AND e.actor_staff_id=NEW.actor_staff_id AND e.action='PAY' AND e.occurred_at=NEW.occurred_at)
 OR NOT EXISTS(SELECT 1 FROM cashbook_entries c WHERE c.source_type='CUSTOMER_ADVANCE_REFUND' AND c.entry_type='CUSTOMER_ADVANCE_REFUND' AND c.source_id=NEW.id AND c.business_id=NEW.business_id AND c.branch_id=NEW.branch_id AND c.currency_code=NEW.currency_code AND c.method='CASH' AND c.amount_delta_minor=-NEW.amount_minor AND c.money_account_id=NEW.money_account_id AND c.actor_staff_id=NEW.actor_staff_id AND c.occurred_at=NEW.occurred_at)
 THEN RAISE EXCEPTION 'Refund requires matching cash and handover evidence' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE CONSTRAINT TRIGGER advance_refund_cash_required AFTER INSERT ON customer_advance_refund_payments DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION verify_advance_refund_payment();
CREATE FUNCTION guard_advance_refund_cashbook() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN
  IF OLD.source_type='CUSTOMER_ADVANCE_REFUND' OR OLD.entry_type='CUSTOMER_ADVANCE_REFUND' THEN RAISE EXCEPTION 'Refund cashbook evidence is immutable'; END IF;
  RETURN OLD;
 END IF;
 IF TG_OP='UPDATE' THEN
  IF OLD.source_type='CUSTOMER_ADVANCE_REFUND' OR OLD.entry_type='CUSTOMER_ADVANCE_REFUND' THEN
   IF (to_jsonb(NEW)-ARRAY['operating_day_id','staff_shift_id']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['operating_day_id','staff_shift_id']) THEN RAISE EXCEPTION 'Refund cashbook economic identity is immutable'; END IF;
  ELSIF NEW.source_type='CUSTOMER_ADVANCE_REFUND' OR NEW.entry_type='CUSTOMER_ADVANCE_REFUND' THEN RAISE EXCEPTION 'Cannot relabel existing cash evidence'; END IF;
 END IF;
 IF NEW.source_type='CUSTOMER_ADVANCE_REFUND' OR NEW.entry_type='CUSTOMER_ADVANCE_REFUND' THEN
  IF NEW.source_type<>'CUSTOMER_ADVANCE_REFUND' OR NEW.entry_type<>'CUSTOMER_ADVANCE_REFUND' OR NOT EXISTS(SELECT 1 FROM customer_advance_refund_payments p WHERE p.id=NEW.source_id AND p.business_id=NEW.business_id AND p.branch_id=NEW.branch_id AND p.currency_code=NEW.currency_code AND NEW.method='CASH' AND NEW.amount_delta_minor=-p.amount_minor AND p.money_account_id=NEW.money_account_id AND p.actor_staff_id=NEW.actor_staff_id AND p.occurred_at=NEW.occurred_at)
  THEN RAISE EXCEPTION 'Invalid refund cashbook evidence' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER advance_refund_cashbook_guard BEFORE INSERT OR UPDATE OR DELETE ON cashbook_entries FOR EACH ROW EXECUTE FUNCTION guard_advance_refund_cashbook();
-- A command identity is shared across the advance movement and refund
-- lifecycle. PAY event and its exact matching cash movement share one key.
CREATE FUNCTION guard_advance_command_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('advance-command:'||NEW.business_id||':'||NEW.command_id,0));
 IF EXISTS(SELECT 1 FROM customer_advance_movements WHERE business_id=NEW.business_id AND command_id=NEW.command_id)
 OR EXISTS(SELECT 1 FROM customer_advance_refund_requests WHERE business_id=NEW.business_id AND command_id=NEW.command_id)
 OR EXISTS(SELECT 1 FROM customer_advance_refund_events WHERE business_id=NEW.business_id AND command_id=NEW.command_id)
 THEN
  IF TG_TABLE_NAME='customer_advance_refund_events' THEN
   IF NEW.action='PAY' AND EXISTS(SELECT 1 FROM customer_advance_refund_payments p WHERE p.business_id=NEW.business_id AND p.command_id=NEW.command_id AND p.refund_id=NEW.refund_id AND p.actor_staff_id=NEW.actor_staff_id)
    AND NOT EXISTS(SELECT 1 FROM customer_advance_refund_events WHERE business_id=NEW.business_id AND command_id=NEW.command_id)
   THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'Advance command identity already consumed' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER advance_00_command_identity BEFORE INSERT ON customer_advance_receipts FOR EACH ROW EXECUTE FUNCTION guard_advance_command_identity();
CREATE TRIGGER advance_00_command_identity BEFORE INSERT ON customer_advance_allocations FOR EACH ROW EXECUTE FUNCTION guard_advance_command_identity();
CREATE TRIGGER advance_00_command_identity BEFORE INSERT ON customer_advance_refund_requests FOR EACH ROW EXECUTE FUNCTION guard_advance_command_identity();
CREATE TRIGGER advance_00_command_identity BEFORE INSERT ON customer_advance_refund_events FOR EACH ROW EXECUTE FUNCTION guard_advance_command_identity();
CREATE TRIGGER advance_00_command_identity BEFORE INSERT ON customer_advance_refund_payments FOR EACH ROW EXECUTE FUNCTION guard_advance_command_identity();
COMMIT;
