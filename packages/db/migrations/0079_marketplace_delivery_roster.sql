BEGIN;
-- Roster only. No dispatch, route, customer location or financial authority.
CREATE TABLE marketplace_delivery_riders (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 business_id uuid NOT NULL,
 branch_id uuid NOT NULL,
 staff_id uuid NOT NULL,
 vehicle_type text NOT NULL CHECK(vehicle_type IN ('BICYCLE','MOTORBIKE','TRICYCLE','CAR','VAN','TRUCK','ON_FOOT')),
 service_area text NOT NULL CHECK(length(trim(service_area)) BETWEEN 1 AND 100),
 enabled boolean NOT NULL DEFAULT true,
 availability text NOT NULL DEFAULT 'OFF_DUTY' CHECK(availability IN ('OFF_DUTY','AVAILABLE','UNAVAILABLE')),
 availability_expires_at timestamptz,
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(business_id,branch_id,staff_id),
 FOREIGN KEY(business_id,branch_id) REFERENCES branches(business_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(staff_id) REFERENCES staff(id) ON DELETE RESTRICT,
 CHECK((availability='AVAILABLE')=(availability_expires_at IS NOT NULL)),
 CHECK(enabled OR availability='OFF_DUTY')
);
CREATE INDEX marketplace_delivery_rider_scope ON marketplace_delivery_riders(business_id,branch_id,enabled,staff_id);
CREATE FUNCTION marketplace_validate_rider_scope() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN
  IF NOT EXISTS(SELECT 1 FROM staff s WHERE s.id=NEW.staff_id AND s.business_id=NEW.business_id) THEN
   RAISE EXCEPTION 'Rider staff must belong to the same business' USING ERRCODE='23514',CONSTRAINT='marketplace_delivery_rider_scope_guard';
  END IF;
  IF TG_OP='UPDATE' AND (NEW.id,NEW.business_id,NEW.branch_id,NEW.staff_id) IS DISTINCT FROM (OLD.id,OLD.business_id,OLD.branch_id,OLD.staff_id) THEN
   RAISE EXCEPTION 'Rider identity is immutable' USING ERRCODE='23514',CONSTRAINT='marketplace_delivery_rider_identity_guard';
  END IF;
  RETURN NEW;
 END $$;
CREATE TRIGGER marketplace_delivery_rider_scope_guard BEFORE INSERT OR UPDATE ON marketplace_delivery_riders FOR EACH ROW EXECUTE FUNCTION marketplace_validate_rider_scope();
COMMIT;
