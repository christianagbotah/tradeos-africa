BEGIN;
-- Review-only operational scheduling. No commission, payment or inventory posting.
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE TABLE salon_bookings (
  id uuid PRIMARY KEY,
  business_id uuid NOT NULL REFERENCES businesses(id),
  branch_id uuid NOT NULL,
  staff_id uuid NOT NULL,
  created_by_staff_id uuid NOT NULL,
  chair_code varchar(32) NOT NULL CHECK(chair_code ~ '^[A-Z0-9]+([- ][A-Z0-9]+)*$'),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  state text NOT NULL CHECK(state IN ('BOOKED','IN_SERVICE','COMPLETED','CANCELLED','NO_SHOW')),
  revision integer NOT NULL CHECK(revision BETWEEN 0 AND 2),
  snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(business_id,branch_id) REFERENCES branches(business_id,id),
  FOREIGN KEY(business_id,staff_id) REFERENCES staff(business_id,id),
  FOREIGN KEY(business_id,created_by_staff_id) REFERENCES staff(business_id,id),
  CHECK(ends_at-starts_at BETWEEN interval '5 minutes' AND interval '12 hours'),
  CHECK(jsonb_typeof(snapshot)='object' AND snapshot ?& ARRAY['bookingId','businessId','branchId','staffId','createdByStaffId','chairCode','serviceLabel','startsAt','endsAt','state','revision','events']),
  CHECK(snapshot->>'bookingId'=id::text AND snapshot->>'businessId'=business_id::text AND snapshot->>'branchId'=branch_id::text AND snapshot->>'staffId'=staff_id::text AND snapshot->>'createdByStaffId'=created_by_staff_id::text),
  CHECK(snapshot->>'chairCode'=chair_code AND (snapshot->>'startsAt')::timestamptz=starts_at AND (snapshot->>'endsAt')::timestamptz=ends_at AND snapshot->>'state'=state AND (snapshot->>'revision')::integer=revision),
  CHECK(jsonb_typeof(snapshot->'events')='array' AND jsonb_array_length(snapshot->'events')=revision),
  -- Staff cannot be booked across two branches at the same time.
  CONSTRAINT salon_staff_no_overlap EXCLUDE USING gist (business_id WITH =,staff_id WITH =,tstzrange(starts_at,ends_at,'[)') WITH &&) WHERE (state NOT IN ('CANCELLED','NO_SHOW')),
  CONSTRAINT salon_chair_no_overlap EXCLUDE USING gist (business_id WITH =,branch_id WITH =,chair_code WITH =,tstzrange(starts_at,ends_at,'[)') WITH &&) WHERE (state NOT IN ('CANCELLED','NO_SHOW'))
);
CREATE INDEX salon_booking_calendar ON salon_bookings(business_id,branch_id,starts_at,id);
CREATE FUNCTION guard_salon_booking() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Appointment history cannot be deleted'; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.revision<>0 OR NEW.state<>'BOOKED' THEN RAISE EXCEPTION 'New booking must start at revision zero'; END IF;
 ELSE
  IF ROW(NEW.id,NEW.business_id,NEW.branch_id,NEW.staff_id,NEW.created_by_staff_id,NEW.chair_code,NEW.starts_at,NEW.ends_at,NEW.created_at)
      IS DISTINCT FROM ROW(OLD.id,OLD.business_id,OLD.branch_id,OLD.staff_id,OLD.created_by_staff_id,OLD.chair_code,OLD.starts_at,OLD.ends_at,OLD.created_at)
   OR (NEW.snapshot-ARRAY['state','revision','events']) IS DISTINCT FROM (OLD.snapshot-ARRAY['state','revision','events'])
   OR NEW.revision<>OLD.revision+1 OR ((NEW.snapshot->'events')-(NEW.revision-1)) IS DISTINCT FROM (OLD.snapshot->'events')
   OR NOT ((OLD.state='BOOKED' AND NEW.state IN ('IN_SERVICE','CANCELLED','NO_SHOW')) OR (OLD.state='IN_SERVICE' AND NEW.state='COMPLETED'))
  THEN RAISE EXCEPTION 'Appointment identity and history are immutable'; END IF;
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER salon_booking_guard BEFORE INSERT OR UPDATE OR DELETE ON salon_bookings FOR EACH ROW EXECUTE FUNCTION guard_salon_booking();
COMMIT;
