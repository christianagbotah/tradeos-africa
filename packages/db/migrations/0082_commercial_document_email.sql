BEGIN;
-- Private immutable prepared PDF evidence. No accounting or stock posting.
ALTER TABLE commercial_documents ADD CONSTRAINT commercial_documents_delivery_scope UNIQUE(business_id,branch_id,id);
CREATE TABLE commercial_document_emails (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 business_id uuid NOT NULL,
 branch_id uuid NOT NULL,
 document_id uuid NOT NULL,
 client_request_id uuid NOT NULL,
 created_by_staff_id uuid NOT NULL REFERENCES staff(id),
 document_revision timestamptz NOT NULL,
 document_number text NOT NULL,
 recipient_email varchar(180) NOT NULL,
 recipient_name varchar(180) NOT NULL,
 pdf_bytes bytea NOT NULL CHECK(octet_length(pdf_bytes) BETWEEN 5 AND 2097152),
 pdf_sha256 char(64) NOT NULL CHECK(pdf_sha256 ~ '^[0-9a-f]{64}$'),
 status text NOT NULL DEFAULT 'PREPARED' CHECK(status IN ('PREPARED','QUEUED','SENDING','ACCEPTED','REVIEW_REQUIRED','CANCELLED')),
 sender_email varchar(254),
 authorized_by_staff_id uuid REFERENCES staff(id),
 authorized_at timestamptz,
 attempted_at timestamptz,
 accepted_at timestamptz,
 provider_message_id varchar(255),
 last_error_code varchar(80),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(business_id,client_request_id),
 FOREIGN KEY(business_id,branch_id,document_id) REFERENCES commercial_documents(business_id,branch_id,id),
 CHECK(status NOT IN ('QUEUED','SENDING','ACCEPTED','REVIEW_REQUIRED') OR
  (authorized_at IS NOT NULL AND authorized_by_staff_id IS NOT NULL AND sender_email IS NOT NULL)),
 CHECK(status NOT IN ('SENDING','ACCEPTED','REVIEW_REQUIRED') OR attempted_at IS NOT NULL),
 CHECK(status <> 'ACCEPTED' OR (accepted_at IS NOT NULL AND length(trim(provider_message_id))>0 AND provider_message_id IS NOT NULL))
);
-- One unresolved or accepted email per issued document. No blind retries.
CREATE UNIQUE INDEX commercial_email_one_delivery ON commercial_document_emails(document_id) WHERE status<>'CANCELLED';
CREATE INDEX commercial_email_queue ON commercial_document_emails(created_at) WHERE status='QUEUED';
CREATE INDEX commercial_email_history ON commercial_document_emails(business_id,document_id,created_at DESC);
CREATE FUNCTION guard_commercial_email() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.status<>'PREPARED' OR NEW.authorized_at IS NOT NULL OR NEW.attempted_at IS NOT NULL THEN
   RAISE EXCEPTION 'Commercial email must be prepared first';
  END IF;
 ELSE
  IF ROW(NEW.business_id,NEW.branch_id,NEW.document_id,NEW.client_request_id,NEW.created_by_staff_id,NEW.document_revision,NEW.document_number,NEW.recipient_email,NEW.recipient_name,NEW.pdf_bytes,NEW.pdf_sha256,NEW.created_at)
   IS DISTINCT FROM ROW(OLD.business_id,OLD.branch_id,OLD.document_id,OLD.client_request_id,OLD.created_by_staff_id,OLD.document_revision,OLD.document_number,OLD.recipient_email,OLD.recipient_name,OLD.pdf_bytes,OLD.pdf_sha256,OLD.created_at) THEN
   RAISE EXCEPTION 'Immutable commercial email evidence';
  END IF;
  IF NOT ((OLD.status='PREPARED' AND NEW.status IN ('QUEUED','CANCELLED')) OR
    (OLD.status='QUEUED' AND NEW.status IN ('SENDING','CANCELLED')) OR
    (OLD.status='SENDING' AND NEW.status IN ('ACCEPTED','REVIEW_REQUIRED'))) THEN
   RAISE EXCEPTION 'Invalid commercial email transition';
  END IF;
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER commercial_email_guard BEFORE INSERT OR UPDATE ON commercial_document_emails
 FOR EACH ROW EXECUTE FUNCTION guard_commercial_email();
COMMIT;
