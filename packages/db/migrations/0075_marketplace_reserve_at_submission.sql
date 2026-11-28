BEGIN;
-- New requests reserve before merchant acknowledgement. Existing acknowledged
-- holds remain protected. Expired or terminal requests never count as active.
CREATE OR REPLACE FUNCTION marketplace_active_stock_holds(b uuid,br uuid,i uuid,u text) RETURNS numeric
 LANGUAGE sql VOLATILE AS $$
 SELECT COALESCE(sum(h.quantity),0) FROM marketplace_stock_holds h
 JOIN marketplace_pickup_requests r ON r.id=h.request_id
 WHERE h.business_id=b AND h.branch_id=br AND h.item_id=i AND h.stock_unit_code=u
 AND r.state IN ('REQUESTED','ACKNOWLEDGED') AND r.expires_at>clock_timestamp() AND r.stock_hold_expires_at>clock_timestamp()
 $$;
CREATE OR REPLACE FUNCTION marketplace_guard_stock_basis() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN
  IF (NEW.stock_unit_code IS DISTINCT FROM OLD.stock_unit_code OR NEW.track_stock IS DISTINCT FROM OLD.track_stock OR NEW.is_active IS DISTINCT FROM OLD.is_active)
   AND EXISTS(SELECT 1 FROM marketplace_stock_holds h JOIN marketplace_pickup_requests r ON r.id=h.request_id
    WHERE h.business_id=OLD.business_id AND h.item_id=OLD.id AND r.state IN ('REQUESTED','ACKNOWLEDGED')
    AND r.expires_at>clock_timestamp() AND r.stock_hold_expires_at>clock_timestamp()) THEN
   RAISE EXCEPTION 'Release active marketplace stock holds before changing stock basis' USING ERRCODE='23514',CONSTRAINT='marketplace_stock_basis_guard';
  END IF;
  RETURN NEW;
 END $$;
COMMIT;
