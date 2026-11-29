BEGIN;
-- Optional consented coarse commercial pickup point; no consumer location table.
ALTER TABLE marketplace_storefronts ADD COLUMN public_latitude double precision,
 ADD COLUMN public_longitude double precision,
 ADD CONSTRAINT marketplace_pickup_coordinates CHECK(
 (public_latitude IS NULL AND public_longitude IS NULL) OR
 (public_latitude IS NOT NULL AND public_longitude IS NOT NULL AND public_latitude BETWEEN -90 AND 90 AND public_longitude BETWEEN -180 AND 180));
CREATE INDEX marketplace_pickup_latitude ON marketplace_storefronts(public_latitude)
 WHERE state='PUBLISHED' AND public_latitude IS NOT NULL;
-- Enforce tenant isolation at the database boundary as well as in API queries.
ALTER TABLE marketplace_storefront_units ADD COLUMN business_id uuid;
UPDATE marketplace_storefront_units u SET business_id=s.business_id FROM marketplace_storefronts s WHERE s.id=u.storefront_id;
ALTER TABLE marketplace_storefront_units ALTER COLUMN business_id SET NOT NULL;
CREATE UNIQUE INDEX marketplace_catalog_item_scope ON catalog_items(business_id,id);
ALTER TABLE marketplace_storefront_units
 ADD FOREIGN KEY(business_id,storefront_id) REFERENCES marketplace_storefronts(business_id,id) ON DELETE CASCADE,
 ADD FOREIGN KEY(business_id,item_id) REFERENCES catalog_items(business_id,id) ON DELETE CASCADE;
COMMIT;
