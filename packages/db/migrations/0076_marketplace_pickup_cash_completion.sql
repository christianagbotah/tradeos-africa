BEGIN;
-- Collection is an actual POS sale, not an additional payment system.
ALTER TABLE marketplace_pickup_requests DROP CONSTRAINT marketplace_pickup_requests_state_check;
ALTER TABLE marketplace_pickup_requests ADD CONSTRAINT marketplace_pickup_requests_state_check CHECK(state IN ('REQUESTED','ACKNOWLEDGED','DECLINED','CANCELLED','COMPLETED'));
ALTER TABLE marketplace_pickup_request_events DROP CONSTRAINT marketplace_pickup_request_events_state_check;
ALTER TABLE marketplace_pickup_request_events ADD CONSTRAINT marketplace_pickup_request_events_state_check CHECK(state IN ('REQUESTED','ACKNOWLEDGED','DECLINED','CANCELLED','COMPLETED'));
CREATE UNIQUE INDEX marketplace_sale_full_scope ON sales(business_id,branch_id,id);
CREATE TABLE marketplace_pickup_completions(
 request_id uuid PRIMARY KEY,
 business_id uuid NOT NULL,
 branch_id uuid NOT NULL,
 sale_id uuid NOT NULL UNIQUE,
 amount_minor bigint NOT NULL CHECK(amount_minor>0 AND amount_minor<=9007199254740991),
 actor_user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
 received_at timestamptz NOT NULL,
 FOREIGN KEY(business_id,branch_id,request_id) REFERENCES marketplace_pickup_requests(business_id,branch_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(business_id,branch_id,sale_id) REFERENCES sales(business_id,branch_id,id) ON DELETE RESTRICT
);
COMMIT;
