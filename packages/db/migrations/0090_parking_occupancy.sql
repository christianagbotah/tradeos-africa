BEGIN;
-- Numbered bays are capacity evidence, not payment authorization.
CREATE TABLE parking_bays(
 id uuid PRIMARY KEY,business_id uuid NOT NULL REFERENCES businesses(id),branch_id uuid NOT NULL,
 bay_code text NOT NULL CHECK(bay_code ~ '^[A-Z0-9]+(-[A-Z0-9]+)*$' AND length(bay_code)<=24),
 created_by_staff_id uuid NOT NULL,created_at timestamptz NOT NULL,
 UNIQUE(business_id,branch_id,bay_code),UNIQUE(business_id,branch_id,id),
 FOREIGN KEY(business_id,branch_id) REFERENCES branches(business_id,id),
 FOREIGN KEY(business_id,created_by_staff_id) REFERENCES staff(business_id,id)
);
CREATE TABLE parking_sessions(
 id uuid PRIMARY KEY,business_id uuid NOT NULL,branch_id uuid NOT NULL,bay_id uuid NOT NULL,
 entry_command_id uuid NOT NULL,entered_by_staff_id uuid NOT NULL,entered_at timestamptz NOT NULL,
 exit_command_id uuid,exited_by_staff_id uuid,exited_at timestamptz,exit_reason text,
 UNIQUE(business_id,entry_command_id),UNIQUE(business_id,exit_command_id),
 FOREIGN KEY(business_id,branch_id,bay_id) REFERENCES parking_bays(business_id,branch_id,id),
 FOREIGN KEY(business_id,entered_by_staff_id) REFERENCES staff(business_id,id),
 FOREIGN KEY(business_id,exited_by_staff_id) REFERENCES staff(business_id,id),
 CHECK((exit_command_id IS NULL AND exited_by_staff_id IS NULL AND exited_at IS NULL AND exit_reason IS NULL)
 OR (exit_command_id IS NOT NULL AND exited_by_staff_id IS NOT NULL AND exited_at IS NOT NULL AND exit_reason IS NOT NULL AND exited_at>=entered_at AND length(trim(exit_reason)) BETWEEN 1 AND 250 AND exit_command_id<>entry_command_id))
);
CREATE UNIQUE INDEX parking_one_active_session_per_bay ON parking_sessions(bay_id) WHERE exited_at IS NULL;
CREATE INDEX parking_session_branch_history ON parking_sessions(business_id,branch_id,entered_at DESC);
CREATE FUNCTION guard_parking_session() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Parking session history is immutable'; END IF;
 IF TG_OP='UPDATE' THEN
  IF OLD.exited_at IS NOT NULL OR NEW.exited_at IS NULL OR (to_jsonb(NEW)-ARRAY['exit_command_id','exited_by_staff_id','exited_at','exit_reason']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['exit_command_id','exited_by_staff_id','exited_at','exit_reason'])
  THEN RAISE EXCEPTION 'Parking session entry and completed exits are immutable'; END IF;
 END IF;
 IF TG_OP='INSERT' THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('parking-command:'||NEW.business_id||':'||NEW.entry_command_id,0));
  IF NEW.exited_at IS NOT NULL OR EXISTS(SELECT 1 FROM parking_sessions WHERE business_id=NEW.business_id AND exit_command_id=NEW.entry_command_id)
  THEN RAISE EXCEPTION 'Invalid parking entry command' USING ERRCODE='23514'; END IF;
 ELSE
  PERFORM pg_advisory_xact_lock(hashtextextended('parking-command:'||NEW.business_id||':'||NEW.exit_command_id,0));
  IF EXISTS(SELECT 1 FROM parking_sessions WHERE business_id=NEW.business_id AND entry_command_id=NEW.exit_command_id)
  THEN RAISE EXCEPTION 'Invalid parking exit command' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER parking_session_guard BEFORE INSERT OR UPDATE OR DELETE ON parking_sessions FOR EACH ROW EXECUTE FUNCTION guard_parking_session();
CREATE FUNCTION guard_parking_bay() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'Parking bay identity is immutable; use a separately reviewed capacity change.';
END;
$$;
CREATE TRIGGER parking_bay_guard BEFORE UPDATE OR DELETE ON parking_bays FOR EACH ROW EXECUTE FUNCTION guard_parking_bay();
COMMIT;
