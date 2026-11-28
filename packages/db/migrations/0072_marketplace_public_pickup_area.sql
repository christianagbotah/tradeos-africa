BEGIN;
-- Optional consented coarse commercial pickup point; no consumer location table.
ALTER TABLE marketplace_storefronts ADD COLUMN public_latitude double precision,
 ADD COLUMN public_longitude double precision,
 ADD CONSTRAINT marketplace_pickup_coordinates CHECK(
 (public_latitude IS NULL AND public_longitude IS NULL) OR
 (public_latitude IS NOT NULL AND public_longitude IS NOT NULL AND public_latitude BETWEEN -90 AND 90 AND public_longitude BETWEEN -180 AND 180));
CREATE INDEX marketplace_pickup_latitude ON marketplace_storefronts(public_latitude)
 WHERE state='PUBLISHED' AND public_latitude IS NOT NULL;
COMMIT;
