BEGIN;

-- A separate LIVE contract. Never change the immutable TEST attempts or
-- provisioning-only credential collection_enabled=false boundary.
-- No existing merchant is activated by this migration.
CREATE TABLE hosted_gateway_live_admissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  branch_id uuid NOT NULL REFERENCES branches(id),
  provider_code text NOT NULL CHECK(provider_code IN ('PAYSTACK','FLUTTERWAVE')),
  credential_revision integer NOT NULL CHECK(credential_revision>0),
  currency_code char(3) NOT NULL CHECK(currency_code='GHS'),
  payment_method text NOT NULL CHECK(payment_method IN ('MOMO','CARD')),
  clearing_account_id uuid NOT NULL,
  merchant_account_reference varchar(180) NOT NULL CHECK(length(btrim(merchant_account_reference)) BETWEEN 3 AND 180),
  evidence_reference varchar(180) NOT NULL CHECK(length(btrim(evidence_reference)) BETWEEN 8 AND 180),
  reviewed_by_platform_user_id uuid NOT NULL REFERENCES platform_users(id),
  approved_by_platform_user_id uuid NOT NULL REFERENCES platform_users(id),
  admitted_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(business_id,branch_id,provider_code,credential_revision,payment_method),
  UNIQUE(business_id,id),
  CHECK(reviewed_by_platform_user_id<>approved_by_platform_user_id),
  FOREIGN KEY(business_id,clearing_account_id) REFERENCES money_accounts(business_id,id)
);
-- Revocation is append-only and does not rewrite the historical approval.
CREATE TABLE hosted_gateway_live_revocations (
  admission_id uuid PRIMARY KEY REFERENCES hosted_gateway_live_admissions(id),
  business_id uuid NOT NULL REFERENCES businesses(id),
  revoked_by_platform_user_id uuid NOT NULL REFERENCES platform_users(id),
  reason_code text NOT NULL CHECK(reason_code ~ '^[A-Z][A-Z0-9_]{2,63}$'),
  revoked_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(business_id,admission_id) REFERENCES hosted_gateway_live_admissions(business_id,id)
);
CREATE FUNCTION verify_hosted_live_admission_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS(
    SELECT 1 FROM business_merchant_gateway_credentials c
    JOIN businesses b ON b.id=c.business_id
    JOIN branches br ON br.business_id=b.id AND br.id=NEW.branch_id
    JOIN money_accounts a ON a.business_id=b.id AND a.id=NEW.clearing_account_id
    JOIN business_payment_gateway_preferences p ON p.business_id=b.id
    WHERE c.business_id=NEW.business_id AND c.provider_code=NEW.provider_code
      AND c.environment='LIVE' AND c.status='VERIFIED' AND c.verified_at IS NOT NULL
      AND c.activation_requested_at IS NOT NULL AND c.revision=NEW.credential_revision
      AND b.status='ACTIVE' AND b.country_code='GH' AND b.currency_code=NEW.currency_code
      AND br.is_active AND a.active AND a.method=NEW.payment_method
      AND a.currency_code=NEW.currency_code AND (a.branch_id IS NULL OR a.branch_id=br.id)
      AND a.provider=NEW.provider_code AND a.kind='OTHER'
      AND p.provider_code=NEW.provider_code
  ) THEN RAISE EXCEPTION 'Hosted LIVE admission must match the verified merchant revision and provider clearing account'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER hosted_live_admission_scope BEFORE INSERT ON hosted_gateway_live_admissions
FOR EACH ROW EXECUTE FUNCTION verify_hosted_live_admission_scope();

-- A canonical, immutable LIVE sale/payment snapshot. No provider calls occur
-- in a database migration. INITIATING is durable before any network POST.
CREATE TABLE hosted_gateway_live_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  branch_id uuid NOT NULL REFERENCES branches(id),
  sale_id uuid NOT NULL REFERENCES sales(id),
  payment_id uuid NOT NULL REFERENCES payments(id),
  admission_id uuid NOT NULL REFERENCES hosted_gateway_live_admissions(id),
  provider_code text NOT NULL CHECK(provider_code IN ('PAYSTACK','FLUTTERWAVE')),
  credential_revision integer NOT NULL CHECK(credential_revision>0),
  client_reference varchar(36) NOT NULL CHECK(client_reference ~ '^TOL-[0-9a-f]{24}$'),
  expected_amount_minor bigint NOT NULL CHECK(expected_amount_minor>0),
  currency_code char(3) NOT NULL CHECK(currency_code='GHS'),
  payment_method text NOT NULL CHECK(payment_method IN ('MOMO','CARD')),
  clearing_account_id uuid NOT NULL,
  state text NOT NULL DEFAULT 'PREPARED' CHECK(state IN ('PREPARED','INITIATING','READY','OUTCOME_UNKNOWN','REVIEW_REQUIRED','RECONCILED')),
  checkout_url text,
  provider_transaction_id varchar(128),
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(business_id,id),UNIQUE(business_id,sale_id),UNIQUE(payment_id),UNIQUE(provider_code,client_reference),
  FOREIGN KEY(business_id,admission_id) REFERENCES hosted_gateway_live_admissions(business_id,id),
  FOREIGN KEY(business_id,clearing_account_id) REFERENCES money_accounts(business_id,id),
  CHECK(checkout_url IS NULL OR length(checkout_url) BETWEEN 10 AND 2048),
  CHECK(state<>'READY' OR checkout_url IS NOT NULL),
  CHECK((state='RECONCILED' AND provider_transaction_id IS NOT NULL AND verified_at IS NOT NULL) OR (state<>'RECONCILED' AND provider_transaction_id IS NULL AND verified_at IS NULL))
);
CREATE UNIQUE INDEX hosted_live_unique_provider_transaction ON hosted_gateway_live_attempts(provider_code,provider_transaction_id) WHERE provider_transaction_id IS NOT NULL;
CREATE INDEX hosted_live_pending_monitor ON hosted_gateway_live_attempts(business_id,branch_id,state,updated_at);
CREATE FUNCTION verify_hosted_live_attempt_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
   IF (NEW.business_id,NEW.branch_id,NEW.sale_id,NEW.payment_id,NEW.admission_id,NEW.provider_code,
       NEW.credential_revision,NEW.client_reference,NEW.expected_amount_minor,NEW.currency_code,
       NEW.payment_method,NEW.clearing_account_id,NEW.created_at)
   IS DISTINCT FROM (OLD.business_id,OLD.branch_id,OLD.sale_id,OLD.payment_id,OLD.admission_id,OLD.provider_code,
       OLD.credential_revision,OLD.client_reference,OLD.expected_amount_minor,OLD.currency_code,
       OLD.payment_method,OLD.clearing_account_id,OLD.created_at)
   THEN RAISE EXCEPTION 'Hosted LIVE attempt identity is immutable'; END IF;
   IF OLD.state='RECONCILED' AND NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'Reconciled payment is immutable'; END IF;
   IF NEW.state<>OLD.state AND NOT (
     (OLD.state='PREPARED' AND NEW.state IN ('INITIATING','REVIEW_REQUIRED')) OR
     (OLD.state='INITIATING' AND NEW.state IN ('READY','OUTCOME_UNKNOWN','REVIEW_REQUIRED','RECONCILED')) OR
     (OLD.state IN ('READY','OUTCOME_UNKNOWN') AND NEW.state IN ('REVIEW_REQUIRED','RECONCILED'))
   ) THEN RAISE EXCEPTION 'Invalid hosted LIVE attempt transition'; END IF;
   IF OLD.checkout_url IS NOT NULL AND NEW.checkout_url IS DISTINCT FROM OLD.checkout_url
   THEN RAISE EXCEPTION 'Original provider checkout cannot be replaced'; END IF;
   IF NEW.state='RECONCILED' AND NOT EXISTS(
      SELECT 1 FROM sales s JOIN payments p ON p.sale_id=s.id AND p.business_id=s.business_id
      JOIN cashbook_entries e ON e.business_id=s.business_id AND e.source_id=p.id AND e.source_type='PAYMENT'
      WHERE s.id=NEW.sale_id AND s.business_id=NEW.business_id AND s.branch_id=NEW.branch_id
      AND s.status='COMPLETED' AND p.id=NEW.payment_id AND p.status='SUCCEEDED'
      AND p.provider_reference=NEW.provider_transaction_id AND p.amount_minor=NEW.expected_amount_minor
      AND p.method=NEW.payment_method AND p.currency_code=NEW.currency_code
      AND e.money_account_id=NEW.clearing_account_id AND e.amount_delta_minor=NEW.expected_amount_minor
      AND e.entry_type='SALE_RECEIPT' AND e.branch_id=NEW.branch_id AND e.currency_code=NEW.currency_code
   ) THEN RAISE EXCEPTION 'Hosted LIVE reconciliation must match canonical payment and receipt posting'; END IF;
   RETURN NEW;
 END IF;
 IF NEW.state<>'PREPARED' OR NEW.checkout_url IS NOT NULL OR NEW.provider_transaction_id IS NOT NULL OR NEW.verified_at IS NOT NULL
 THEN RAISE EXCEPTION 'Hosted LIVE attempt must start unpaid'; END IF;
 IF NOT EXISTS(
   SELECT 1 FROM hosted_gateway_live_admissions a
   JOIN sales s ON s.id=NEW.sale_id AND s.business_id=a.business_id
   JOIN payments p ON p.id=NEW.payment_id AND p.sale_id=s.id AND p.business_id=s.business_id
   JOIN business_merchant_gateway_credentials c ON c.business_id=a.business_id AND c.provider_code=a.provider_code
   WHERE a.id=NEW.admission_id AND a.business_id=NEW.business_id AND a.branch_id=NEW.branch_id
   AND a.provider_code=NEW.provider_code AND a.credential_revision=NEW.credential_revision
   AND a.currency_code=NEW.currency_code AND a.payment_method=NEW.payment_method AND a.clearing_account_id=NEW.clearing_account_id
   AND c.environment='LIVE' AND c.status='VERIFIED' AND c.revision=a.credential_revision AND c.activation_requested_at IS NOT NULL
   AND s.branch_id=a.branch_id AND p.branch_id=a.branch_id AND s.status='OPEN' AND p.status='PENDING'
   AND s.currency_code=a.currency_code AND p.currency_code=a.currency_code
   AND s.total_minor=NEW.expected_amount_minor AND p.amount_minor=NEW.expected_amount_minor AND p.method=a.payment_method
   AND NOT EXISTS(SELECT 1 FROM payments other WHERE other.sale_id=s.id AND other.id<>p.id)
   AND NOT EXISTS(SELECT 1 FROM hosted_gateway_live_revocations rev WHERE rev.admission_id=a.id)
   AND NOT EXISTS(SELECT 1 FROM hubtel_sale_checkout_attempts old WHERE old.sale_id=s.id)
   AND NOT EXISTS(SELECT 1 FROM gateway_collection_attempts old WHERE old.sale_id=s.id)
 ) THEN RAISE EXCEPTION 'Hosted LIVE attempt must match one admitted unpaid sale'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER hosted_live_attempt_scope BEFORE INSERT OR UPDATE ON hosted_gateway_live_attempts
FOR EACH ROW EXECUTE FUNCTION verify_hosted_live_attempt_scope();

CREATE TABLE hosted_gateway_live_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  attempt_id uuid NOT NULL,
  event_type text NOT NULL CHECK(event_type IN ('PREPARED','INITIATING','READY','OUTCOME_UNKNOWN','VERIFY_REQUESTED','UNPAID','REVIEW_REQUIRED','RECONCILED')),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(business_id,attempt_id) REFERENCES hosted_gateway_live_attempts(business_id,id)
);
CREATE FUNCTION block_hosted_live_evidence_changes() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Hosted LIVE approval and evidence is append-only'; END; $$;
CREATE TRIGGER hosted_live_admission_immutable BEFORE UPDATE OR DELETE ON hosted_gateway_live_admissions FOR EACH ROW EXECUTE FUNCTION block_hosted_live_evidence_changes();
CREATE TRIGGER hosted_live_revocation_immutable BEFORE UPDATE OR DELETE ON hosted_gateway_live_revocations FOR EACH ROW EXECUTE FUNCTION block_hosted_live_evidence_changes();
CREATE TRIGGER hosted_live_event_immutable BEFORE UPDATE OR DELETE ON hosted_gateway_live_events FOR EACH ROW EXECUTE FUNCTION block_hosted_live_evidence_changes();
CREATE TRIGGER hosted_live_attempt_no_delete BEFORE DELETE ON hosted_gateway_live_attempts FOR EACH ROW EXECUTE FUNCTION block_hosted_live_evidence_changes();
COMMIT;
