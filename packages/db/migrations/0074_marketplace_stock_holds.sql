BEGIN;
-- A reservation is a temporary availability hold, never an inventory movement or sale.
ALTER TABLE marketplace_pickup_requests ADD COLUMN stock_hold_expires_at timestamptz;
ALTER TABLE marketplace_pickup_request_events ADD COLUMN event_kind text NOT NULL DEFAULT 'STATE_CHANGED'
 CHECK(event_kind IN ('STATE_CHANGED','STOCK_RESERVED'));
CREATE UNIQUE INDEX marketplace_request_full_scope ON marketplace_pickup_requests(business_id,branch_id,id);
CREATE TABLE marketplace_stock_holds(
 request_id uuid NOT NULL,
 business_id uuid NOT NULL,
 branch_id uuid NOT NULL,
 item_id uuid NOT NULL,
 stock_unit_code text NOT NULL,
 quantity numeric(24,8) NOT NULL CHECK(quantity>0),
 PRIMARY KEY(request_id,item_id,stock_unit_code),
 FOREIGN KEY(business_id,branch_id,request_id) REFERENCES marketplace_pickup_requests(business_id,branch_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(business_id,item_id) REFERENCES catalog_items(business_id,id) ON DELETE RESTRICT
);
CREATE INDEX marketplace_stock_hold_scope ON marketplace_stock_holds(business_id,branch_id,item_id,stock_unit_code);
CREATE FUNCTION marketplace_active_stock_holds(b uuid,br uuid,i uuid,u text) RETURNS numeric
 LANGUAGE sql VOLATILE AS $$
 SELECT COALESCE(sum(h.quantity),0) FROM marketplace_stock_holds h
 JOIN marketplace_pickup_requests r ON r.id=h.request_id
 WHERE h.business_id=b AND h.branch_id=br AND h.item_id=i AND h.stock_unit_code=u
 AND r.state='ACKNOWLEDGED' AND r.expires_at>clock_timestamp() AND r.stock_hold_expires_at>clock_timestamp()
 $$;
-- All existing journal writers, including older runtime and offline replay, must
-- serialize AVAILABLE stock deductions against reservation creation on the same
-- catalog row. Positive movements do not consume availability.
CREATE FUNCTION marketplace_guard_stock_movement() RETURNS trigger LANGUAGE plpgsql AS $$
 DECLARE held numeric; available numeric;
 BEGIN
  IF NEW.location_type <> 'AVAILABLE' OR NEW.quantity_delta>=0 THEN RETURN NEW; END IF;
  PERFORM id FROM catalog_items WHERE id=NEW.item_id AND business_id=NEW.business_id FOR UPDATE;
  held:=marketplace_active_stock_holds(NEW.business_id,NEW.branch_id,NEW.item_id,NEW.stock_unit_code);
  IF held>0 THEN
   SELECT COALESCE(sum(quantity_delta),0) INTO available FROM inventory_movements
   WHERE business_id=NEW.business_id AND branch_id=NEW.branch_id AND item_id=NEW.item_id
    AND stock_unit_code=NEW.stock_unit_code AND location_type='AVAILABLE';
   IF available+NEW.quantity_delta<held THEN
    RAISE EXCEPTION 'Stock is reserved for marketplace pickup' USING ERRCODE='23514',CONSTRAINT='marketplace_stock_hold_guard';
   END IF;
  END IF;
  RETURN NEW;
 END $$;
CREATE TRIGGER marketplace_stock_hold_guard BEFORE INSERT ON inventory_movements
 FOR EACH ROW EXECUTE FUNCTION marketplace_guard_stock_movement();
-- Keep the base unit and tracking semantics stable while a hold exists.
CREATE FUNCTION marketplace_guard_stock_basis() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN
  IF (NEW.stock_unit_code IS DISTINCT FROM OLD.stock_unit_code OR NEW.track_stock IS DISTINCT FROM OLD.track_stock OR NEW.is_active IS DISTINCT FROM OLD.is_active)
   AND EXISTS(SELECT 1 FROM marketplace_stock_holds h JOIN marketplace_pickup_requests r ON r.id=h.request_id
    WHERE h.business_id=OLD.business_id AND h.item_id=OLD.id AND r.state='ACKNOWLEDGED'
    AND r.expires_at>clock_timestamp() AND r.stock_hold_expires_at>clock_timestamp()) THEN
   RAISE EXCEPTION 'Release active marketplace stock holds before changing stock basis' USING ERRCODE='23514',CONSTRAINT='marketplace_stock_basis_guard';
  END IF;
  RETURN NEW;
 END $$;
CREATE TRIGGER marketplace_stock_basis_guard BEFORE UPDATE OF stock_unit_code,track_stock,is_active ON catalog_items
 FOR EACH ROW EXECUTE FUNCTION marketplace_guard_stock_basis();
COMMIT;
