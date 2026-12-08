BEGIN;
-- Future restaurant preparation review; sequence 0083 is reserved by a separate proposal.
-- Operational preparation tickets never post sales, payments or inventory.
CREATE TABLE kitchen_preparation_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  branch_id uuid NOT NULL,
  order_reference varchar(128) NOT NULL CHECK (length(trim(order_reference))>0),
  pickup_number varchar(40) NOT NULL CHECK (length(trim(pickup_number))>0),
  created_by_staff_id uuid NOT NULL,
  state text NOT NULL CHECK(state IN ('NEW','ACCEPTED','PREPARING','READY','SERVED','CLOSED','CANCELLED')),
  revision integer NOT NULL CHECK(revision BETWEEN 0 AND 13),
  snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(business_id,branch_id) REFERENCES branches(business_id,id),
  FOREIGN KEY(business_id,created_by_staff_id) REFERENCES staff(business_id,id),
  UNIQUE(business_id,branch_id,order_reference),
  CHECK(jsonb_typeof(snapshot)='object' AND snapshot ?& ARRAY['id','businessId','branchId','orderReference','pickupNumber','state','revision','lines','stations','events']),
  CHECK(snapshot->>'id'=id::text AND snapshot->>'businessId'=business_id::text AND snapshot->>'branchId'=branch_id::text),
  CHECK(snapshot->>'orderReference'=order_reference AND snapshot->>'pickupNumber'=pickup_number),
  CHECK(snapshot->>'state'=state AND (snapshot->>'revision')::integer=revision),
  CHECK(jsonb_typeof(snapshot->'events')='array' AND jsonb_array_length(snapshot->'events')=revision)
);
CREATE UNIQUE INDEX kitchen_active_pickup_number ON kitchen_preparation_tickets(business_id,branch_id,pickup_number)
 WHERE state NOT IN ('CLOSED','CANCELLED');
CREATE INDEX kitchen_active_queue ON kitchen_preparation_tickets(business_id,branch_id,created_at,id)
 WHERE state NOT IN ('CLOSED','CANCELLED');
CREATE FUNCTION guard_kitchen_preparation_ticket() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' THEN
   IF NEW.revision<>0 OR NEW.state<>'NEW' THEN RAISE EXCEPTION 'New kitchen ticket must start at revision zero'; END IF;
 ELSE
   IF ROW(NEW.id,NEW.business_id,NEW.branch_id,NEW.order_reference,NEW.pickup_number,NEW.created_by_staff_id,NEW.created_at)
     IS DISTINCT FROM ROW(OLD.id,OLD.business_id,OLD.branch_id,OLD.order_reference,OLD.pickup_number,OLD.created_by_staff_id,OLD.created_at)
     OR (NEW.snapshot - ARRAY['revision','state','stations','events']) IS DISTINCT FROM (OLD.snapshot - ARRAY['revision','state','stations','events'])
     OR OLD.state IN ('CLOSED','CANCELLED') OR NEW.revision<>OLD.revision+1
     OR ((NEW.snapshot->'events') - (NEW.revision-1)) IS DISTINCT FROM (OLD.snapshot->'events')
   THEN RAISE EXCEPTION 'Kitchen ticket identity and event history are immutable'; END IF;
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER kitchen_preparation_ticket_guard BEFORE INSERT OR UPDATE ON kitchen_preparation_tickets
 FOR EACH ROW EXECUTE FUNCTION guard_kitchen_preparation_ticket();
COMMIT;
