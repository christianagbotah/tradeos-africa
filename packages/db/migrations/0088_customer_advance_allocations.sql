BEGIN;
-- Applying a deposit to an already posted credit obligation is a non-cash
-- movement: debit the advance liability, credit customer receivables.
ALTER TABLE customer_account_entries DROP CONSTRAINT customer_account_entries_entry_type_check;
ALTER TABLE customer_account_entries ADD CHECK(entry_type IN ('CREDIT_SALE','PAYMENT','CREDIT_REFUND','ADJUSTMENT','ADVANCE_ALLOCATION'));
ALTER TABLE customer_credit_allocations DROP CONSTRAINT customer_credit_allocations_source_type_check;
ALTER TABLE customer_credit_allocations ADD CHECK(source_type IN ('PAYMENT','CREDIT_REFUND','ADVANCE_ALLOCATION'));
CREATE TABLE customer_advance_allocations(
 id uuid PRIMARY KEY, business_id uuid NOT NULL REFERENCES businesses(id), branch_id uuid NOT NULL,
 customer_id uuid NOT NULL REFERENCES customers(id), actor_staff_id uuid NOT NULL,
 command_id uuid NOT NULL, sale_id uuid NOT NULL REFERENCES sales(id),
 obligation_id uuid NOT NULL REFERENCES customer_credit_obligations(id),
 revision integer NOT NULL CHECK(revision BETWEEN 1 AND 10000),
 amount_minor bigint NOT NULL CHECK(amount_minor BETWEEN 1 AND 9007199254740991),
 balance_after_minor bigint NOT NULL CHECK(balance_after_minor BETWEEN 0 AND 9007199254740991),
 currency_code char(3) NOT NULL, note text NOT NULL CHECK(length(trim(note)) BETWEEN 1 AND 500),
 occurred_at timestamptz NOT NULL,
 UNIQUE(business_id,command_id), UNIQUE(business_id,branch_id,customer_id,currency_code,revision),
 FOREIGN KEY(business_id,branch_id) REFERENCES branches(business_id,id),
 FOREIGN KEY(business_id,actor_staff_id) REFERENCES staff(business_id,id)
);
CREATE INDEX customer_advance_allocation_period ON customer_advance_allocations(business_id,branch_id,occurred_at);
CREATE VIEW customer_advance_movements AS
 SELECT id,business_id,branch_id,customer_id,actor_staff_id,command_id,revision,amount_minor,balance_after_minor,currency_code,note,occurred_at,'RECEIVE'::text AS kind,money_account_id,NULL::uuid AS sale_id,NULL::uuid AS obligation_id
 FROM customer_advance_receipts
 UNION ALL
 SELECT id,business_id,branch_id,customer_id,actor_staff_id,command_id,revision,amount_minor,balance_after_minor,currency_code,note,occurred_at,'ALLOCATE_TO_POSTED_SALE',NULL::uuid,sale_id,obligation_id
 FROM customer_advance_allocations;
CREATE OR REPLACE FUNCTION guard_customer_advance_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prior_revision integer; prior_balance bigint;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Advance receipts are immutable'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('advance-command:'||NEW.business_id||':'||NEW.command_id,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('customer-advance:'||NEW.business_id||':'||NEW.branch_id||':'||NEW.customer_id||':'||NEW.currency_code,0));
 IF EXISTS(SELECT 1 FROM customer_advance_allocations WHERE business_id=NEW.business_id AND command_id=NEW.command_id)
 OR NOT EXISTS(SELECT 1 FROM customers c WHERE c.id=NEW.customer_id AND c.business_id=NEW.business_id AND c.is_active)
 OR NOT EXISTS(SELECT 1 FROM money_accounts a WHERE a.id=NEW.money_account_id AND a.business_id=NEW.business_id AND (a.branch_id IS NULL OR a.branch_id=NEW.branch_id) AND a.method='CASH' AND a.active AND a.currency_code=NEW.currency_code)
 THEN RAISE EXCEPTION 'Invalid advance receipt scope or command' USING ERRCODE='23514'; END IF;
 SELECT revision,balance_after_minor INTO prior_revision,prior_balance FROM customer_advance_movements WHERE business_id=NEW.business_id AND branch_id=NEW.branch_id AND customer_id=NEW.customer_id AND currency_code=NEW.currency_code ORDER BY revision DESC LIMIT 1;
 IF NEW.revision<>COALESCE(prior_revision,0)+1 OR NEW.balance_after_minor<>COALESCE(prior_balance,0)+NEW.amount_minor THEN RAISE EXCEPTION 'Advance balance or revision conflict' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE FUNCTION guard_customer_advance_allocation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prior_revision integer; prior_balance bigint;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Advance allocations are immutable'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('advance-command:'||NEW.business_id||':'||NEW.command_id,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('customer-advance:'||NEW.business_id||':'||NEW.branch_id||':'||NEW.customer_id||':'||NEW.currency_code,0));
 IF EXISTS(SELECT 1 FROM customer_advance_receipts WHERE business_id=NEW.business_id AND command_id=NEW.command_id)
 OR NOT EXISTS(SELECT 1 FROM customer_credit_obligations o JOIN sales s ON s.id=o.sale_id
 WHERE o.id=NEW.obligation_id AND o.sale_id=NEW.sale_id AND o.business_id=NEW.business_id AND o.branch_id=NEW.branch_id
 AND o.customer_id=NEW.customer_id AND o.currency_code=NEW.currency_code AND o.open_minor>=NEW.amount_minor
 AND s.business_id=NEW.business_id AND s.branch_id=NEW.branch_id AND s.customer_id=NEW.customer_id
 AND s.status IN ('COMPLETED','PARTIALLY_REFUNDED'))
 THEN RAISE EXCEPTION 'Invalid advance allocation evidence' USING ERRCODE='23514'; END IF;
 SELECT revision,balance_after_minor INTO prior_revision,prior_balance FROM customer_advance_movements WHERE business_id=NEW.business_id AND branch_id=NEW.branch_id AND customer_id=NEW.customer_id AND currency_code=NEW.currency_code ORDER BY revision DESC LIMIT 1;
 IF NEW.revision<>COALESCE(prior_revision,0)+1 OR NEW.balance_after_minor<>COALESCE(prior_balance,0)-NEW.amount_minor THEN RAISE EXCEPTION 'Advance balance or revision conflict' USING ERRCODE='23514'; END IF;
 UPDATE customer_credit_obligations SET open_minor=open_minor-NEW.amount_minor WHERE id=NEW.obligation_id AND open_minor>=NEW.amount_minor;
 IF NOT FOUND THEN RAISE EXCEPTION 'Advance exceeds outstanding obligation' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER customer_advance_allocation_guard BEFORE INSERT OR UPDATE OR DELETE ON customer_advance_allocations FOR EACH ROW EXECUTE FUNCTION guard_customer_advance_allocation();
CREATE FUNCTION verify_advance_allocation_ledger() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM customer_account_entries e WHERE e.business_id=NEW.business_id AND e.branch_id=NEW.branch_id AND e.customer_id=NEW.customer_id AND e.currency_code=NEW.currency_code AND e.entry_type='ADVANCE_ALLOCATION' AND e.source_type='CUSTOMER_ADVANCE_ALLOCATION' AND e.source_id=NEW.id AND e.balance_delta_minor=-NEW.amount_minor AND e.actor_staff_id=NEW.actor_staff_id AND e.occurred_at=NEW.occurred_at)
 OR NOT EXISTS(SELECT 1 FROM customer_credit_allocations c WHERE c.business_id=NEW.business_id AND c.obligation_id=NEW.obligation_id AND c.source_type='ADVANCE_ALLOCATION' AND c.source_id=NEW.id AND c.amount_minor=NEW.amount_minor AND c.allocated_at=NEW.occurred_at)
 THEN RAISE EXCEPTION 'Advance allocation requires matching receivable evidence' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE CONSTRAINT TRIGGER advance_allocation_ledger_required AFTER INSERT ON customer_advance_allocations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION verify_advance_allocation_ledger();
CREATE UNIQUE INDEX customer_advance_ledger_once ON customer_account_entries(source_id) WHERE source_type='CUSTOMER_ADVANCE_ALLOCATION';
CREATE UNIQUE INDEX customer_advance_obligation_once ON customer_credit_allocations(source_id) WHERE source_type='ADVANCE_ALLOCATION';
-- Protect the exact paired evidence, while leaving existing credit/refund
-- rows and the canonical obligation's future payment/refund updates untouched.
CREATE FUNCTION guard_advance_receivable_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_TABLE_NAME='customer_account_entries' THEN
  IF TG_OP<>'INSERT' THEN
   IF OLD.entry_type='ADVANCE_ALLOCATION' OR OLD.source_type='CUSTOMER_ADVANCE_ALLOCATION' THEN RAISE EXCEPTION 'Advance receivable evidence is immutable'; END IF;
   IF TG_OP='DELETE' THEN RETURN OLD; END IF;
   IF NEW.entry_type='ADVANCE_ALLOCATION' OR NEW.source_type='CUSTOMER_ADVANCE_ALLOCATION' THEN RAISE EXCEPTION 'Cannot relabel existing receivable evidence'; END IF;
  END IF;
  IF NEW.entry_type='ADVANCE_ALLOCATION' OR NEW.source_type='CUSTOMER_ADVANCE_ALLOCATION' THEN
   IF NEW.entry_type<>'ADVANCE_ALLOCATION' OR NEW.source_type<>'CUSTOMER_ADVANCE_ALLOCATION' OR NOT EXISTS(
    SELECT 1 FROM customer_advance_allocations a WHERE a.id=NEW.source_id AND a.business_id=NEW.business_id
    AND a.branch_id=NEW.branch_id AND a.customer_id=NEW.customer_id AND a.currency_code=NEW.currency_code
    AND NEW.balance_delta_minor=-a.amount_minor AND NEW.actor_staff_id=a.actor_staff_id AND NEW.occurred_at=a.occurred_at)
   THEN RAISE EXCEPTION 'Invalid advance receivable evidence' USING ERRCODE='23514'; END IF;
  END IF;
 ELSE
  IF TG_OP<>'INSERT' THEN
   IF OLD.source_type='ADVANCE_ALLOCATION' THEN RAISE EXCEPTION 'Advance obligation evidence is immutable'; END IF;
   IF TG_OP='DELETE' THEN RETURN OLD; END IF;
   IF NEW.source_type='ADVANCE_ALLOCATION' THEN RAISE EXCEPTION 'Cannot relabel existing obligation evidence'; END IF;
  END IF;
  IF NEW.source_type='ADVANCE_ALLOCATION' AND NOT EXISTS(
    SELECT 1 FROM customer_advance_allocations a WHERE a.id=NEW.source_id AND a.business_id=NEW.business_id
    AND a.obligation_id=NEW.obligation_id AND a.amount_minor=NEW.amount_minor AND a.occurred_at=NEW.allocated_at)
  THEN RAISE EXCEPTION 'Invalid advance obligation evidence' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER advance_receivable_evidence_guard BEFORE INSERT OR UPDATE OR DELETE ON customer_account_entries FOR EACH ROW EXECUTE FUNCTION guard_advance_receivable_evidence();
CREATE TRIGGER advance_obligation_evidence_guard BEFORE INSERT OR UPDATE OR DELETE ON customer_credit_allocations FOR EACH ROW EXECUTE FUNCTION guard_advance_receivable_evidence();
COMMIT;
