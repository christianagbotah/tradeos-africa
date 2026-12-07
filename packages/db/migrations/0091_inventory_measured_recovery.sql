BEGIN;
-- Measured recovery uses a single kilogram stock basis. Repacking expenses
-- already posted in the cashbook remain expenses; never capitalize them twice.
CREATE TABLE inventory_recoveries (
 id uuid PRIMARY KEY,business_id uuid NOT NULL REFERENCES businesses(id),branch_id uuid NOT NULL,
 item_id uuid NOT NULL,actor_staff_id uuid NOT NULL,command_id uuid NOT NULL,
 source_location text NOT NULL CHECK(source_location IN ('QUARANTINE','DAMAGED')),
 input_kg numeric(24,8) NOT NULL CHECK(input_kg>0),
 recovered_kg numeric(24,8) NOT NULL CHECK(recovered_kg>=0),
 waste_kg numeric(24,8) NOT NULL CHECK(waste_kg>=0),
 input_value_minor bigint NOT NULL CHECK(input_value_minor BETWEEN 0 AND 9007199254740991),
 recovered_value_minor bigint NOT NULL CHECK(recovered_value_minor>=0),
 loss_minor bigint NOT NULL CHECK(loss_minor>=0),
 packing_expense_id uuid REFERENCES expenses(id),
 packing_expense_minor bigint NOT NULL CHECK(packing_expense_minor>=0),
 currency_code char(3) NOT NULL,note text NOT NULL CHECK(length(trim(note)) BETWEEN 1 AND 500),
 occurred_at timestamptz NOT NULL,
 UNIQUE(business_id,command_id), UNIQUE(packing_expense_id),
 FOREIGN KEY(business_id,branch_id) REFERENCES branches(business_id,id),
 FOREIGN KEY(business_id,item_id) REFERENCES catalog_items(business_id,id),
 FOREIGN KEY(business_id,actor_staff_id) REFERENCES staff(business_id,id),
 CHECK(input_kg=recovered_kg+waste_kg),
 CHECK(input_value_minor=recovered_value_minor+loss_minor),
 CHECK(recovered_kg>0 OR recovered_value_minor=0),
 CHECK(waste_kg>0 OR loss_minor=0),
 CHECK((packing_expense_id IS NULL AND packing_expense_minor=0) OR (packing_expense_id IS NOT NULL AND packing_expense_minor>0))
);
CREATE INDEX inventory_recovery_period ON inventory_recoveries(business_id,branch_id,occurred_at);
CREATE FUNCTION guard_inventory_recovery() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Inventory recovery evidence is immutable'; END IF;
 IF NOT EXISTS(SELECT 1 FROM catalog_items i WHERE i.id=NEW.item_id AND i.business_id=NEW.business_id AND i.is_active AND i.track_stock AND i.kind='PRODUCT' AND i.stock_unit_code='kg')
 OR NOT EXISTS(SELECT 1 FROM businesses b WHERE b.id=NEW.business_id AND b.currency_code=NEW.currency_code)
 OR (NEW.packing_expense_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM expenses e WHERE e.id=NEW.packing_expense_id AND e.business_id=NEW.business_id AND e.branch_id=NEW.branch_id AND e.status='POSTED' AND e.currency_code=NEW.currency_code AND e.amount_minor=NEW.packing_expense_minor AND e.occurred_at<=NEW.occurred_at AND EXISTS(SELECT 1 FROM cashbook_entries c WHERE c.business_id=e.business_id AND c.branch_id=e.branch_id AND c.source_id=e.id AND c.source_type='EXPENSE' AND c.entry_type='EXPENSE' AND c.amount_delta_minor=-e.amount_minor AND c.currency_code=e.currency_code AND c.method=e.method)))
 THEN RAISE EXCEPTION 'Invalid measured recovery scope or packing expense' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER inventory_recovery_guard BEFORE INSERT OR UPDATE OR DELETE ON inventory_recoveries FOR EACH ROW EXECUTE FUNCTION guard_inventory_recovery();
CREATE UNIQUE INDEX inventory_recovery_location_once ON inventory_movements(reference_id,location_type) WHERE reference_type='INVENTORY_RECOVERY';
CREATE FUNCTION guard_inventory_recovery_movement() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN
  IF OLD.reference_type='INVENTORY_RECOVERY' THEN RAISE EXCEPTION 'Recovery stock evidence is immutable'; END IF;
  RETURN OLD;
 END IF;
 IF TG_OP='UPDATE' THEN
  IF OLD.reference_type='INVENTORY_RECOVERY' OR NEW.reference_type='INVENTORY_RECOVERY' THEN RAISE EXCEPTION 'Recovery stock evidence is immutable'; END IF;
 END IF;
 IF NEW.reference_type='INVENTORY_RECOVERY' AND NOT EXISTS(
  SELECT 1 FROM inventory_recoveries r WHERE r.id=NEW.reference_id AND r.business_id=NEW.business_id AND r.branch_id=NEW.branch_id AND r.item_id=NEW.item_id AND NEW.stock_unit_code='kg' AND r.actor_staff_id=NEW.actor_staff_id AND r.occurred_at=NEW.occurred_at
  AND ((NEW.location_type=r.source_location AND NEW.quantity_delta=-r.input_kg AND NEW.reason='TRANSFORMATION_INPUT')
   OR (NEW.location_type='AVAILABLE' AND NEW.quantity_delta=r.recovered_kg AND NEW.reason='TRANSFORMATION_OUTPUT')
   OR (NEW.location_type='WASTE' AND NEW.quantity_delta=r.waste_kg AND NEW.reason='WASTAGE'))
 ) THEN RAISE EXCEPTION 'Recovery stock movement lacks matching evidence' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER inventory_recovery_movement_guard BEFORE INSERT OR UPDATE OR DELETE ON inventory_movements FOR EACH ROW EXECUTE FUNCTION guard_inventory_recovery_movement();
CREATE FUNCTION verify_inventory_recovery_movements() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
 SELECT count(*) INTO n FROM inventory_movements WHERE reference_type='INVENTORY_RECOVERY' AND reference_id=NEW.id;
 IF n<>1+(CASE WHEN NEW.recovered_kg>0 THEN 1 ELSE 0 END)+(CASE WHEN NEW.waste_kg>0 THEN 1 ELSE 0 END) THEN RAISE EXCEPTION 'Incomplete recovery stock evidence' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE CONSTRAINT TRIGGER inventory_recovery_movements_required AFTER INSERT ON inventory_recoveries DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION verify_inventory_recovery_movements();
-- Loss of damaged stock is noncash operating expense. Packing is already
-- present in expenses and must not be added a second time.
CREATE VIEW financial_operating_expenses AS
 SELECT business_id,branch_id,occurred_at,amount_minor,status FROM expenses
 UNION ALL SELECT business_id,branch_id,occurred_at,loss_minor,'POSTED' FROM inventory_recoveries;
COMMIT;
