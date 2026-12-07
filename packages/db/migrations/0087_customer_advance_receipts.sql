BEGIN;
-- Manual cash advances only in this increment. Separate customer liability;
-- no allocation, refund, external payment provider or stock mutation.
ALTER TABLE cashbook_entries DROP CONSTRAINT cashbook_entries_entry_type_check;
ALTER TABLE cashbook_entries ADD CHECK(entry_type IN ('SALE_RECEIPT','CUSTOMER_PAYMENT','PURCHASE_PAYMENT','SUPPLIER_PAYMENT','SALE_REFUND','PURCHASE_RETURN_RECOVERY','EXPENSE','OPENING_BALANCE','ADJUSTMENT','OWNER_INJECTION','OWNER_WITHDRAWAL','TRANSFER_OUT','TRANSFER_IN','CUSTOMER_ADVANCE_RECEIPT'));
CREATE TABLE customer_advance_receipts (
 id uuid PRIMARY KEY,
 business_id uuid NOT NULL REFERENCES businesses(id),
 branch_id uuid NOT NULL,
 customer_id uuid NOT NULL REFERENCES customers(id),
 actor_staff_id uuid NOT NULL,
 money_account_id uuid NOT NULL,
 command_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision BETWEEN 1 AND 10000),
 amount_minor bigint NOT NULL CHECK(amount_minor BETWEEN 1 AND 9007199254740991),
 balance_after_minor bigint NOT NULL CHECK(balance_after_minor BETWEEN 1 AND 9007199254740991),
 currency_code char(3) NOT NULL,
 note text NOT NULL CHECK(length(trim(note)) BETWEEN 1 AND 500),
 occurred_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(business_id,command_id),
 UNIQUE(business_id,branch_id,customer_id,currency_code,revision),
 FOREIGN KEY(business_id,branch_id) REFERENCES branches(business_id,id),
 FOREIGN KEY(business_id,actor_staff_id) REFERENCES staff(business_id,id),
 FOREIGN KEY(business_id,money_account_id) REFERENCES money_accounts(business_id,id)
);
CREATE INDEX customer_advance_receipt_period ON customer_advance_receipts(business_id,branch_id,occurred_at);
CREATE UNIQUE INDEX customer_advance_cashbook_once ON cashbook_entries(source_id) WHERE source_type='CUSTOMER_ADVANCE_RECEIPT';
CREATE FUNCTION guard_customer_advance_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prior_revision integer; prior_balance bigint;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Advance receipts are immutable'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('customer-advance:'||NEW.business_id||':'||NEW.branch_id||':'||NEW.customer_id||':'||NEW.currency_code,0));
 IF NOT EXISTS(SELECT 1 FROM customers c WHERE c.id=NEW.customer_id AND c.business_id=NEW.business_id AND c.is_active)
 OR NOT EXISTS(SELECT 1 FROM money_accounts a WHERE a.id=NEW.money_account_id AND a.business_id=NEW.business_id AND (a.branch_id IS NULL OR a.branch_id=NEW.branch_id) AND a.method='CASH' AND a.active AND a.currency_code=NEW.currency_code)
 THEN RAISE EXCEPTION 'Invalid advance receipt scope' USING ERRCODE='23514'; END IF;
 SELECT revision,balance_after_minor INTO prior_revision,prior_balance FROM customer_advance_receipts WHERE business_id=NEW.business_id AND branch_id=NEW.branch_id AND customer_id=NEW.customer_id AND currency_code=NEW.currency_code ORDER BY revision DESC LIMIT 1;
 IF NEW.revision<>COALESCE(prior_revision,0)+1 OR NEW.balance_after_minor<>COALESCE(prior_balance,0)+NEW.amount_minor THEN RAISE EXCEPTION 'Advance balance or revision conflict' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER customer_advance_receipt_guard BEFORE INSERT OR UPDATE OR DELETE ON customer_advance_receipts FOR EACH ROW EXECUTE FUNCTION guard_customer_advance_receipt();
CREATE FUNCTION verify_customer_advance_cashbook() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM cashbook_entries e WHERE e.source_type='CUSTOMER_ADVANCE_RECEIPT' AND e.source_id=NEW.id AND e.entry_type='CUSTOMER_ADVANCE_RECEIPT'
 AND e.business_id=NEW.business_id AND e.branch_id=NEW.branch_id AND e.currency_code=NEW.currency_code AND e.method='CASH'
 AND e.amount_delta_minor=NEW.amount_minor AND e.money_account_id=NEW.money_account_id AND e.actor_staff_id=NEW.actor_staff_id AND e.occurred_at=NEW.occurred_at)
 THEN RAISE EXCEPTION 'Advance receipt requires matching cashbook entry' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE CONSTRAINT TRIGGER customer_advance_cashbook_required AFTER INSERT ON customer_advance_receipts DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION verify_customer_advance_cashbook();
-- Protect economic identity while allowing the existing shift/day attribution.
CREATE FUNCTION guard_customer_advance_cashbook_entry() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN
  IF OLD.source_type='CUSTOMER_ADVANCE_RECEIPT' OR OLD.entry_type='CUSTOMER_ADVANCE_RECEIPT' THEN RAISE EXCEPTION 'Advance cashbook evidence is immutable'; END IF;
  RETURN OLD;
 END IF;
 IF TG_OP='UPDATE' THEN
  IF OLD.source_type='CUSTOMER_ADVANCE_RECEIPT' OR OLD.entry_type='CUSTOMER_ADVANCE_RECEIPT' THEN
   IF (to_jsonb(NEW)-ARRAY['operating_day_id','staff_shift_id']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['operating_day_id','staff_shift_id']) THEN RAISE EXCEPTION 'Advance cashbook economic identity is immutable'; END IF;
  ELSIF NEW.source_type='CUSTOMER_ADVANCE_RECEIPT' OR NEW.entry_type='CUSTOMER_ADVANCE_RECEIPT' THEN RAISE EXCEPTION 'Existing cashbook evidence cannot become an advance'; END IF;
 END IF;
 IF NEW.source_type='CUSTOMER_ADVANCE_RECEIPT' OR NEW.entry_type='CUSTOMER_ADVANCE_RECEIPT' THEN
  IF NEW.source_type<>'CUSTOMER_ADVANCE_RECEIPT' OR NEW.entry_type<>'CUSTOMER_ADVANCE_RECEIPT' OR NOT EXISTS(
    SELECT 1 FROM customer_advance_receipts r WHERE r.id=NEW.source_id AND r.business_id=NEW.business_id
    AND r.branch_id=NEW.branch_id AND r.currency_code=NEW.currency_code AND NEW.method='CASH'
    AND r.amount_minor=NEW.amount_delta_minor AND r.money_account_id=NEW.money_account_id AND r.actor_staff_id=NEW.actor_staff_id AND r.occurred_at=NEW.occurred_at)
  THEN RAISE EXCEPTION 'Advance cashbook entry requires matching receipt' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER customer_advance_cashbook_guard BEFORE INSERT OR UPDATE OR DELETE ON cashbook_entries FOR EACH ROW EXECUTE FUNCTION guard_customer_advance_cashbook_entry();
COMMIT;
