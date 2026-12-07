BEGIN;
-- A tab groups canonical posted credit sales; it is not a second sale ledger.
CREATE TABLE bar_tabs(
 id uuid PRIMARY KEY,business_id uuid NOT NULL REFERENCES businesses(id),branch_id uuid NOT NULL,
 customer_id uuid NOT NULL REFERENCES customers(id),label text NOT NULL CHECK(length(trim(label)) BETWEEN 1 AND 80),
 currency_code char(3) NOT NULL,opened_by_staff_id uuid NOT NULL,opened_at timestamptz NOT NULL,
 closed_by_staff_id uuid,closed_at timestamptz,close_command_id uuid,close_note text,
 UNIQUE(business_id,branch_id,id),UNIQUE(business_id,close_command_id),
 FOREIGN KEY(business_id,branch_id) REFERENCES branches(business_id,id),
 FOREIGN KEY(business_id,opened_by_staff_id) REFERENCES staff(business_id,id),
 FOREIGN KEY(business_id,closed_by_staff_id) REFERENCES staff(business_id,id),
 CHECK((closed_at IS NULL AND closed_by_staff_id IS NULL AND close_command_id IS NULL AND close_note IS NULL)
 OR (closed_at IS NOT NULL AND closed_at>=opened_at AND closed_by_staff_id IS NOT NULL AND close_command_id IS NOT NULL AND close_note IS NOT NULL AND length(trim(close_note)) BETWEEN 1 AND 250))
);
CREATE UNIQUE INDEX bar_tab_one_open_per_customer ON bar_tabs(business_id,branch_id,customer_id) WHERE closed_at IS NULL;
CREATE TABLE bar_tab_sales(
 tab_id uuid NOT NULL,business_id uuid NOT NULL,branch_id uuid NOT NULL,
 sale_id uuid PRIMARY KEY REFERENCES sales(id),obligation_id uuid NOT NULL UNIQUE REFERENCES customer_credit_obligations(id),
 command_id uuid NOT NULL,actor_staff_id uuid NOT NULL,linked_at timestamptz NOT NULL,
 UNIQUE(business_id,command_id),
 FOREIGN KEY(business_id,branch_id,tab_id) REFERENCES bar_tabs(business_id,branch_id,id),
 FOREIGN KEY(business_id,actor_staff_id) REFERENCES staff(business_id,id)
);
CREATE INDEX bar_tab_sales_by_tab ON bar_tab_sales(tab_id);
CREATE FUNCTION guard_bar_tab() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Bar tab history is immutable'; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.closed_at IS NOT NULL OR NOT EXISTS(SELECT 1 FROM customers c JOIN businesses b ON b.id=c.business_id WHERE c.id=NEW.customer_id AND c.business_id=NEW.business_id AND c.is_active AND c.credit_limit_minor>0 AND b.business_type='DRINKING_SPOT' AND b.currency_code=NEW.currency_code) THEN RAISE EXCEPTION 'Invalid bar tab scope or customer credit' USING ERRCODE='23514'; END IF;
 ELSE
  IF OLD.closed_at IS NOT NULL OR NEW.closed_at IS NULL OR (to_jsonb(NEW)-ARRAY['closed_at','closed_by_staff_id','close_command_id','close_note']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['closed_at','closed_by_staff_id','close_command_id','close_note']) THEN RAISE EXCEPTION 'Bar tab identity and closed history are immutable'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('bar-tab-command:'||NEW.business_id||':'||NEW.close_command_id,0));
  IF EXISTS(SELECT 1 FROM bar_tab_sales WHERE business_id=NEW.business_id AND command_id=NEW.close_command_id) THEN RAISE EXCEPTION 'Bar tab command used' USING ERRCODE='23514'; END IF;
  PERFORM 1 FROM customer_credit_obligations o JOIN bar_tab_sales l ON l.obligation_id=o.id WHERE l.tab_id=NEW.id ORDER BY o.id FOR UPDATE OF o;
  IF EXISTS(SELECT 1 FROM customer_credit_obligations o JOIN sales s ON s.id=o.sale_id AND s.business_id=o.business_id AND s.branch_id=o.branch_id AND s.customer_id=o.customer_id WHERE o.business_id=NEW.business_id AND o.branch_id=NEW.branch_id AND o.customer_id=NEW.customer_id AND o.currency_code=NEW.currency_code AND o.open_minor>0 AND s.completed_at>=NEW.opened_at AND s.completed_at<=NEW.closed_at AND s.status IN ('COMPLETED','PARTIALLY_REFUNDED')) THEN RAISE EXCEPTION 'Bar tab still has outstanding debt' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER bar_tab_guard BEFORE INSERT OR UPDATE OR DELETE ON bar_tabs FOR EACH ROW EXECUTE FUNCTION guard_bar_tab();
CREATE FUNCTION guard_bar_tab_sale() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE t bar_tabs%ROWTYPE;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Bar tab sale history is immutable'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('bar-tab-command:'||NEW.business_id||':'||NEW.command_id,0));
 SELECT * INTO t FROM bar_tabs WHERE id=NEW.tab_id AND business_id=NEW.business_id AND branch_id=NEW.branch_id FOR UPDATE;
 IF NOT FOUND OR t.closed_at IS NOT NULL OR EXISTS(SELECT 1 FROM bar_tabs WHERE business_id=NEW.business_id AND close_command_id=NEW.command_id)
 OR NOT EXISTS(SELECT 1 FROM sales s JOIN customer_credit_obligations o ON o.sale_id=s.id AND o.business_id=s.business_id AND o.branch_id=s.branch_id AND o.customer_id=s.customer_id WHERE s.id=NEW.sale_id AND o.id=NEW.obligation_id AND s.business_id=t.business_id AND s.branch_id=t.branch_id AND s.customer_id=t.customer_id AND s.currency_code=t.currency_code AND o.currency_code=t.currency_code AND s.status IN ('COMPLETED','PARTIALLY_REFUNDED') AND s.completed_at>=t.opened_at AND s.completed_at<=NEW.linked_at AND o.open_minor>0)
 THEN RAISE EXCEPTION 'Tab requires an unpaid posted sale for its customer and branch' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER bar_tab_sale_guard BEFORE INSERT OR UPDATE OR DELETE ON bar_tab_sales FOR EACH ROW EXECUTE FUNCTION guard_bar_tab_sale();
COMMIT;
