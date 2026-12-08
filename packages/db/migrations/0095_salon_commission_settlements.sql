BEGIN;
-- Approval snapshots a verified, collected service earning. Expense is
-- recognized only when physical cash payment is actually recorded.
CREATE TABLE salon_commission_approvals(
 id uuid PRIMARY KEY,business_id uuid NOT NULL REFERENCES businesses(id),branch_id uuid NOT NULL,
 sale_line_id uuid NOT NULL,sale_id uuid NOT NULL REFERENCES sales(id),attribution_revision integer NOT NULL,
 staff_id uuid NOT NULL,approved_by_staff_id uuid NOT NULL,currency_code char(3) NOT NULL,
 retained_net_minor bigint NOT NULL CHECK(retained_net_minor BETWEEN 1 AND 9007199254740991),
 rate_bps integer NOT NULL CHECK(rate_bps BETWEEN 1 AND 10000),
 amount_minor bigint NOT NULL CHECK(amount_minor BETWEEN 1 AND 9007199254740991),
 note text NOT NULL CHECK(length(trim(note)) BETWEEN 1 AND 500),approved_at timestamptz NOT NULL,
 UNIQUE(business_id,branch_id,id),
 FOREIGN KEY(business_id,branch_id) REFERENCES branches(business_id,id),
 FOREIGN KEY(business_id,staff_id) REFERENCES staff(business_id,id),
 FOREIGN KEY(business_id,approved_by_staff_id) REFERENCES staff(business_id,id),
 FOREIGN KEY(sale_line_id,attribution_revision) REFERENCES salon_service_attribution_events(sale_line_id,revision),
 CHECK(approved_by_staff_id<>staff_id),CHECK(amount_minor=round(retained_net_minor::numeric*rate_bps/10000)::bigint)
);
CREATE TABLE salon_commission_decisions(
 id uuid PRIMARY KEY,business_id uuid NOT NULL,branch_id uuid NOT NULL,approval_id uuid NOT NULL UNIQUE,
 actor_staff_id uuid NOT NULL,command_id uuid NOT NULL,action text NOT NULL CHECK(action IN ('PAY','CANCEL')),
 money_account_id uuid,expense_id uuid UNIQUE REFERENCES expenses(id),
 note text NOT NULL CHECK(length(trim(note)) BETWEEN 1 AND 500),occurred_at timestamptz NOT NULL,
 UNIQUE(business_id,command_id),FOREIGN KEY(business_id,branch_id,approval_id) REFERENCES salon_commission_approvals(business_id,branch_id,id),
 FOREIGN KEY(business_id,actor_staff_id) REFERENCES staff(business_id,id),
 FOREIGN KEY(business_id,money_account_id) REFERENCES money_accounts(business_id,id),
 CHECK((action='PAY' AND money_account_id IS NOT NULL AND expense_id IS NOT NULL) OR (action='CANCEL' AND money_account_id IS NULL AND expense_id IS NULL))
);
CREATE INDEX salon_commission_approval_line ON salon_commission_approvals(sale_line_id);
CREATE VIEW salon_commission_settlement_status AS
 SELECT a.*,COALESCE(d.action,'APPROVED') AS state,d.actor_staff_id AS decision_staff_id,d.command_id AS decision_command_id,d.money_account_id,d.expense_id,d.note AS decision_note,d.occurred_at AS decided_at
 FROM salon_commission_approvals a LEFT JOIN salon_commission_decisions d ON d.approval_id=a.id;
-- A current estimate is calculated from the same accepted-return basis used by
-- the review. Require canonical posted receipts, not merely a COMPLETED label.
CREATE VIEW salon_current_commission_evidence AS
 WITH latest AS (SELECT DISTINCT ON(sale_line_id) * FROM salon_service_attribution_events ORDER BY sale_line_id,revision DESC)
 SELECT a.business_id,a.branch_id,a.sale_line_id,a.sale_id,a.revision,a.staff_id,a.rate_bps,s.currency_code,s.completed_at,l.item_name_snapshot AS service_label,
 l.line_net_minor-COALESCE((SELECT sum(rl.net_revenue_reversal_minor) FROM return_lines rl JOIN return_cases rc ON rc.id=rl.return_case_id WHERE rl.original_sale_line_id=l.id AND rc.original_sale_id=s.id AND rc.business_id=a.business_id AND rc.branch_id=a.branch_id AND rc.status IN ('APPROVED','PROCESSING','COMPLETED')),0) AS retained_net_minor,
 (s.status IN ('COMPLETED','PARTIALLY_REFUNDED','REFUNDED')
 AND s.total_minor>0
 AND COALESCE((SELECT sum(p.amount_minor) FROM payments p WHERE p.sale_id=s.id AND p.business_id=s.business_id AND p.branch_id=s.branch_id AND p.currency_code=s.currency_code AND p.status IN ('SUCCEEDED','REVERSED','PARTIALLY_REVERSED')),0)=s.total_minor
 AND NOT EXISTS(SELECT 1 FROM payments p WHERE p.sale_id=s.id AND p.status NOT IN ('SUCCEEDED','REVERSED','PARTIALLY_REVERSED'))
 AND NOT EXISTS(SELECT 1 FROM customer_credit_obligations o WHERE o.business_id=s.business_id AND o.sale_id=s.id AND o.open_minor<>0)
 AND COALESCE((SELECT sum(p.amount_minor) FROM payments p WHERE p.sale_id=s.id AND p.method='CUSTOMER_CREDIT'),0)=COALESCE((SELECT sum(o.original_minor) FROM customer_credit_obligations o WHERE o.business_id=s.business_id AND o.sale_id=s.id),0)) AS collected
 FROM latest a JOIN sale_lines l ON l.id=a.sale_line_id AND l.sale_id=a.sale_id AND l.business_id=a.business_id AND l.item_kind='SERVICE'
 JOIN sales s ON s.id=a.sale_id AND s.business_id=a.business_id AND s.branch_id=a.branch_id
 JOIN salon_bookings b ON b.id=a.booking_id AND b.business_id=a.business_id AND b.branch_id=a.branch_id AND b.staff_id=a.staff_id AND b.state='COMPLETED'
 WHERE s.completed_at IS NOT NULL AND s.status IN ('COMPLETED','PARTIALLY_REFUNDED','REFUNDED');
CREATE FUNCTION guard_salon_commission_approval() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE e record;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Commission approval evidence is immutable'; END IF;
 PERFORM 1 FROM sales s WHERE s.id=NEW.sale_id AND s.business_id=NEW.business_id AND s.branch_id=NEW.branch_id FOR UPDATE;
 PERFORM 1 FROM sale_lines l WHERE l.id=NEW.sale_line_id AND l.sale_id=NEW.sale_id FOR UPDATE;
 SELECT * INTO e FROM salon_current_commission_evidence WHERE sale_line_id=NEW.sale_line_id AND business_id=NEW.business_id AND branch_id=NEW.branch_id;
 IF NOT FOUND OR NOT e.collected OR e.revision<>NEW.attribution_revision OR e.staff_id<>NEW.staff_id OR e.sale_id<>NEW.sale_id OR e.retained_net_minor<>NEW.retained_net_minor OR e.rate_bps<>NEW.rate_bps OR e.currency_code<>NEW.currency_code
 OR EXISTS(SELECT 1 FROM salon_commission_settlement_status WHERE sale_line_id=NEW.sale_line_id AND state IN ('APPROVED','PAY'))
 THEN RAISE EXCEPTION 'Commission approval requires current collected service evidence and no prior active or paid approval' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER salon_commission_approval_guard BEFORE INSERT OR UPDATE OR DELETE ON salon_commission_approvals FOR EACH ROW EXECUTE FUNCTION guard_salon_commission_approval();
CREATE FUNCTION guard_salon_commission_decision() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE a record; e record;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Commission settlement decision evidence is immutable'; END IF;
 SELECT * INTO a FROM salon_commission_approvals WHERE id=NEW.approval_id AND business_id=NEW.business_id AND branch_id=NEW.branch_id;
 IF NOT FOUND OR NEW.occurred_at<a.approved_at THEN RAISE EXCEPTION 'Commission approval unavailable' USING ERRCODE='23514'; END IF;
 PERFORM 1 FROM sales WHERE id=a.sale_id FOR UPDATE;
 PERFORM 1 FROM sale_lines WHERE id=a.sale_line_id FOR UPDATE;
 PERFORM 1 FROM salon_commission_approvals WHERE id=a.id FOR UPDATE;
 IF NEW.action='PAY' THEN
  SELECT * INTO e FROM salon_current_commission_evidence WHERE sale_line_id=a.sale_line_id AND business_id=a.business_id AND branch_id=a.branch_id;
  IF NOT FOUND OR NOT e.collected OR e.revision<>a.attribution_revision OR e.staff_id<>a.staff_id OR e.retained_net_minor<>a.retained_net_minor OR e.rate_bps<>a.rate_bps OR e.currency_code<>a.currency_code
   OR NEW.actor_staff_id=a.approved_by_staff_id
   OR NOT EXISTS(SELECT 1 FROM expenses ex JOIN expense_categories ec ON ec.id=ex.category_id AND ec.business_id=ex.business_id WHERE ex.id=NEW.expense_id AND ex.business_id=a.business_id AND ex.branch_id=a.branch_id AND ex.currency_code=a.currency_code AND ex.amount_minor=a.amount_minor AND ex.method='CASH' AND ex.money_account_id=NEW.money_account_id AND ex.actor_staff_id=NEW.actor_staff_id AND ex.client_mutation_id='salon-commission:'||NEW.command_id AND ex.occurred_at=NEW.occurred_at AND ec.name='Wages & Staff')
   OR NOT EXISTS(SELECT 1 FROM cashbook_entries c WHERE c.business_id=a.business_id AND c.branch_id=a.branch_id AND c.currency_code=a.currency_code AND c.method='CASH' AND c.money_account_id=NEW.money_account_id AND c.actor_staff_id=NEW.actor_staff_id AND c.source_type='EXPENSE' AND c.source_id=NEW.expense_id AND c.entry_type='EXPENSE' AND c.amount_delta_minor=-a.amount_minor AND c.occurred_at=NEW.occurred_at)
  THEN RAISE EXCEPTION 'Commission payment requires unchanged earning, independent actor and exact staff expense evidence' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER salon_commission_decision_guard BEFORE INSERT OR UPDATE OR DELETE ON salon_commission_decisions FOR EACH ROW EXECUTE FUNCTION guard_salon_commission_decision();
CREATE FUNCTION guard_settled_service_attribution() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM 1 FROM sale_lines WHERE id=NEW.sale_line_id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM salon_commission_settlement_status WHERE sale_line_id=NEW.sale_line_id AND state IN ('APPROVED','PAY')) THEN RAISE EXCEPTION 'Cancel active commission approval before correction; paid attribution requires separate reconciliation' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER salon_00_settled_attribution_guard BEFORE INSERT ON salon_service_attribution_events FOR EACH ROW EXECUTE FUNCTION guard_settled_service_attribution();
-- Prevent silently changing the linked canonical expense after settlement.
CREATE FUNCTION guard_salon_commission_expense() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM salon_commission_decisions WHERE expense_id=OLD.id) THEN RAISE EXCEPTION 'Settled commission expense is immutable'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END;
$$;
CREATE TRIGGER salon_commission_expense_guard BEFORE UPDATE OR DELETE ON expenses FOR EACH ROW EXECUTE FUNCTION guard_salon_commission_expense();
CREATE FUNCTION guard_salon_commission_cashbook() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.source_type='EXPENSE' AND EXISTS(SELECT 1 FROM salon_commission_decisions WHERE expense_id=OLD.source_id) THEN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Settled commission cash evidence is immutable'; END IF;
  IF (to_jsonb(NEW)-ARRAY['operating_day_id','staff_shift_id']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['operating_day_id','staff_shift_id']) THEN RAISE EXCEPTION 'Settled commission cash evidence is immutable'; END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END;
$$;
CREATE TRIGGER salon_commission_cashbook_guard BEFORE UPDATE OR DELETE ON cashbook_entries FOR EACH ROW EXECUTE FUNCTION guard_salon_commission_cashbook();
COMMIT;
