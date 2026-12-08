BEGIN;
-- Cash tips entrusted to the business for named workers are custodial
-- liabilities. Do not post sales revenue, commissions or wage expenses.
ALTER TABLE cashbook_entries DROP CONSTRAINT cashbook_entries_entry_type_check;
ALTER TABLE cashbook_entries ADD CHECK(entry_type IN ('SALE_RECEIPT','CUSTOMER_PAYMENT','PURCHASE_PAYMENT','SUPPLIER_PAYMENT','SALE_REFUND','PURCHASE_RETURN_RECOVERY','EXPENSE','OPENING_BALANCE','ADJUSTMENT','OWNER_INJECTION','OWNER_WITHDRAWAL','TRANSFER_OUT','TRANSFER_IN','CUSTOMER_ADVANCE_RECEIPT','CUSTOMER_ADVANCE_REFUND','SALON_TIP_RECEIPT','SALON_TIP_PAYOUT'));
CREATE TABLE salon_tip_receipts(
 id uuid PRIMARY KEY,business_id uuid NOT NULL REFERENCES businesses(id),branch_id uuid NOT NULL,
 booking_id uuid NOT NULL REFERENCES salon_bookings(id),staff_id uuid NOT NULL,actor_staff_id uuid NOT NULL,
 money_account_id uuid NOT NULL,command_id uuid NOT NULL,currency_code char(3) NOT NULL,
 amount_minor bigint NOT NULL CHECK(amount_minor BETWEEN 1 AND 9007199254740991),
 note text NOT NULL CHECK(length(trim(note)) BETWEEN 1 AND 500),occurred_at timestamptz NOT NULL,
 UNIQUE(business_id,branch_id,id),UNIQUE(business_id,command_id),
 FOREIGN KEY(business_id,branch_id) REFERENCES branches(business_id,id),
 FOREIGN KEY(business_id,staff_id) REFERENCES staff(business_id,id),
 FOREIGN KEY(business_id,actor_staff_id) REFERENCES staff(business_id,id),
 FOREIGN KEY(business_id,money_account_id) REFERENCES money_accounts(business_id,id)
);
CREATE TABLE salon_tip_payouts(
 id uuid PRIMARY KEY,business_id uuid NOT NULL,branch_id uuid NOT NULL,receipt_id uuid NOT NULL UNIQUE,
 actor_staff_id uuid NOT NULL,command_id uuid NOT NULL,note text NOT NULL CHECK(length(trim(note)) BETWEEN 1 AND 500),occurred_at timestamptz NOT NULL,
 UNIQUE(business_id,command_id),
 FOREIGN KEY(business_id,branch_id,receipt_id) REFERENCES salon_tip_receipts(business_id,branch_id,id),
 FOREIGN KEY(business_id,actor_staff_id) REFERENCES staff(business_id,id)
);
CREATE INDEX salon_tip_receipt_scope ON salon_tip_receipts(business_id,branch_id,occurred_at);
CREATE VIEW salon_tip_movements AS
 SELECT r.id,r.business_id,r.branch_id,r.staff_id,r.booking_id,r.actor_staff_id,r.money_account_id,r.command_id,r.currency_code,r.amount_minor,r.note,r.occurred_at,'RECEIVE'::text AS kind,r.id AS receipt_id FROM salon_tip_receipts r
 UNION ALL
 SELECT p.id,r.business_id,r.branch_id,r.staff_id,r.booking_id,p.actor_staff_id,r.money_account_id,p.command_id,r.currency_code,r.amount_minor,p.note,p.occurred_at,'PAY'::text,p.receipt_id FROM salon_tip_payouts p JOIN salon_tip_receipts r ON r.id=p.receipt_id;
CREATE VIEW salon_tip_status AS
 SELECT r.*,p.id AS payout_id,p.actor_staff_id AS payout_actor_staff_id,p.command_id AS payout_command_id,p.note AS payout_note,p.occurred_at AS paid_at
 FROM salon_tip_receipts r LEFT JOIN salon_tip_payouts p ON p.receipt_id=r.id;
CREATE FUNCTION guard_salon_tip_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Tip receipt evidence is immutable'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('salon-tip-command:'||NEW.business_id||':'||NEW.command_id,0));
 IF EXISTS(SELECT 1 FROM salon_tip_payouts WHERE business_id=NEW.business_id AND command_id=NEW.command_id)
 OR NOT EXISTS(SELECT 1 FROM salon_bookings b JOIN businesses bu ON bu.id=b.business_id JOIN staff st ON st.id=b.staff_id AND st.business_id=b.business_id
 WHERE b.id=NEW.booking_id AND b.business_id=NEW.business_id AND b.branch_id=NEW.branch_id AND b.state='COMPLETED' AND b.staff_id=NEW.staff_id AND st.is_active AND bu.business_type='SALON_BARBER' AND bu.currency_code=NEW.currency_code)
 OR NOT EXISTS(SELECT 1 FROM money_accounts a WHERE a.business_id=NEW.business_id AND a.id=NEW.money_account_id AND a.active AND a.method='CASH' AND a.currency_code=NEW.currency_code AND (a.branch_id IS NULL OR a.branch_id=NEW.branch_id))
 THEN RAISE EXCEPTION 'Tip receipt requires a completed service and scoped cash account' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER salon_tip_receipt_guard BEFORE INSERT OR UPDATE OR DELETE ON salon_tip_receipts FOR EACH ROW EXECUTE FUNCTION guard_salon_tip_receipt();
CREATE FUNCTION guard_salon_tip_payout() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r record;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Tip payout evidence is immutable'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('salon-tip-command:'||NEW.business_id||':'||NEW.command_id,0));
 SELECT * INTO r FROM salon_tip_receipts WHERE id=NEW.receipt_id AND business_id=NEW.business_id AND branch_id=NEW.branch_id FOR UPDATE;
 IF NOT FOUND OR NEW.occurred_at<r.occurred_at OR NEW.actor_staff_id=r.staff_id
 OR EXISTS(SELECT 1 FROM salon_tip_receipts WHERE business_id=NEW.business_id AND command_id=NEW.command_id)
 OR NOT EXISTS(SELECT 1 FROM money_accounts a WHERE a.business_id=r.business_id AND a.id=r.money_account_id AND a.active AND a.method='CASH' AND a.currency_code=r.currency_code AND (a.branch_id IS NULL OR a.branch_id=r.branch_id))
 THEN RAISE EXCEPTION 'Tip payout requires receipt, active original cash account and independent actor' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER salon_tip_payout_guard BEFORE INSERT OR UPDATE OR DELETE ON salon_tip_payouts FOR EACH ROW EXECUTE FUNCTION guard_salon_tip_payout();
CREATE UNIQUE INDEX salon_tip_cashbook_once ON cashbook_entries(source_id) WHERE source_type IN ('SALON_TIP_RECEIPT','SALON_TIP_PAYOUT');
CREATE FUNCTION verify_salon_tip_cashbook() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE m record; expected_type text; expected_delta bigint;
BEGIN
 SELECT * INTO m FROM salon_tip_movements WHERE id=NEW.id AND business_id=NEW.business_id AND branch_id=NEW.branch_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Tip movement evidence unavailable' USING ERRCODE='23514'; END IF;
 expected_type:=CASE m.kind WHEN 'RECEIVE' THEN 'SALON_TIP_RECEIPT' ELSE 'SALON_TIP_PAYOUT' END;
 expected_delta:=CASE m.kind WHEN 'RECEIVE' THEN m.amount_minor ELSE -m.amount_minor END;
 IF NOT EXISTS(SELECT 1 FROM cashbook_entries c WHERE c.source_type=expected_type AND c.entry_type=expected_type AND c.source_id=m.id AND c.business_id=m.business_id AND c.branch_id=m.branch_id AND c.actor_staff_id=m.actor_staff_id AND c.money_account_id=m.money_account_id AND c.method='CASH' AND c.currency_code=m.currency_code AND c.amount_delta_minor=expected_delta AND c.occurred_at=m.occurred_at)
 THEN RAISE EXCEPTION 'Tip custody requires matching canonical cashbook evidence' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE CONSTRAINT TRIGGER salon_tip_receipt_cash_required AFTER INSERT ON salon_tip_receipts DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION verify_salon_tip_cashbook();
CREATE CONSTRAINT TRIGGER salon_tip_payout_cash_required AFTER INSERT ON salon_tip_payouts DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION verify_salon_tip_cashbook();
CREATE FUNCTION guard_salon_tip_cashbook() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE m record; expected_type text; expected_delta bigint;
BEGIN
 IF TG_OP='DELETE' THEN
  IF OLD.source_type IN ('SALON_TIP_RECEIPT','SALON_TIP_PAYOUT') OR OLD.entry_type IN ('SALON_TIP_RECEIPT','SALON_TIP_PAYOUT') THEN RAISE EXCEPTION 'Tip cash evidence is immutable'; END IF;
  RETURN OLD;
 END IF;
 IF TG_OP='UPDATE' THEN
  IF OLD.source_type IN ('SALON_TIP_RECEIPT','SALON_TIP_PAYOUT') OR OLD.entry_type IN ('SALON_TIP_RECEIPT','SALON_TIP_PAYOUT') THEN
   IF (to_jsonb(NEW)-ARRAY['operating_day_id','staff_shift_id']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['operating_day_id','staff_shift_id']) THEN RAISE EXCEPTION 'Tip cash evidence is immutable'; END IF;
  ELSIF NEW.source_type IN ('SALON_TIP_RECEIPT','SALON_TIP_PAYOUT') OR NEW.entry_type IN ('SALON_TIP_RECEIPT','SALON_TIP_PAYOUT') THEN RAISE EXCEPTION 'Existing cash evidence cannot become a tip'; END IF;
 END IF;
 IF NEW.source_type IN ('SALON_TIP_RECEIPT','SALON_TIP_PAYOUT') OR NEW.entry_type IN ('SALON_TIP_RECEIPT','SALON_TIP_PAYOUT') THEN
  SELECT * INTO m FROM salon_tip_movements WHERE id=NEW.source_id AND business_id=NEW.business_id AND branch_id=NEW.branch_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Tip cash evidence requires movement' USING ERRCODE='23514'; END IF;
  expected_type:=CASE m.kind WHEN 'RECEIVE' THEN 'SALON_TIP_RECEIPT' ELSE 'SALON_TIP_PAYOUT' END;
  expected_delta:=CASE m.kind WHEN 'RECEIVE' THEN m.amount_minor ELSE -m.amount_minor END;
  IF NEW.source_type<>expected_type OR NEW.entry_type<>expected_type OR NEW.method<>'CASH' OR NEW.currency_code<>m.currency_code OR NEW.amount_delta_minor<>expected_delta OR NEW.money_account_id IS DISTINCT FROM m.money_account_id OR NEW.actor_staff_id IS DISTINCT FROM m.actor_staff_id OR NEW.occurred_at<>m.occurred_at THEN RAISE EXCEPTION 'Tip cash evidence does not match movement' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER salon_tip_cashbook_guard BEFORE INSERT OR UPDATE OR DELETE ON cashbook_entries FOR EACH ROW EXECUTE FUNCTION guard_salon_tip_cashbook();
COMMIT;
