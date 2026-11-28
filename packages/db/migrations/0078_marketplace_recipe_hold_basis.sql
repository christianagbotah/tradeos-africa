BEGIN;
-- Retain output identities independently of editable storefront snapshots.
CREATE TABLE marketplace_pickup_recipe_outputs (
 request_id uuid NOT NULL,
 business_id uuid NOT NULL,
 branch_id uuid NOT NULL,
 output_item_id uuid NOT NULL,
 PRIMARY KEY(request_id,output_item_id),
 FOREIGN KEY(business_id,branch_id,request_id) REFERENCES marketplace_pickup_requests(business_id,branch_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(business_id,output_item_id) REFERENCES catalog_items(business_id,id) ON DELETE RESTRICT
);
CREATE FUNCTION marketplace_guard_recipe_output_record() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN
  IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Pickup recipe output evidence is immutable' USING ERRCODE='23514',CONSTRAINT='marketplace_recipe_output_immutable'; END IF;
  PERFORM id FROM catalog_items WHERE business_id=NEW.business_id AND id=NEW.output_item_id AND kind='PREPARED_PRODUCT' AND is_active FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM marketplace_pickup_requests r WHERE r.id=NEW.request_id AND r.business_id=NEW.business_id AND r.branch_id=NEW.branch_id AND r.state='REQUESTED' AND r.expires_at>clock_timestamp() AND r.stock_hold_expires_at>clock_timestamp()) THEN
   RAISE EXCEPTION 'Recipe output must belong to a current held pickup' USING ERRCODE='23514',CONSTRAINT='marketplace_recipe_output_scope_guard';
  END IF;
  RETURN NEW;
 END $$;
CREATE TRIGGER marketplace_recipe_output_record_guard BEFORE INSERT OR UPDATE OR DELETE ON marketplace_pickup_recipe_outputs FOR EACH ROW EXECUTE FUNCTION marketplace_guard_recipe_output_record();
CREATE INDEX marketplace_pickup_recipe_output_scope ON marketplace_pickup_recipe_outputs(business_id,output_item_id);
CREATE FUNCTION marketplace_recipe_output_held(b uuid,i uuid) RETURNS boolean LANGUAGE sql VOLATILE AS $$
 SELECT EXISTS(SELECT 1 FROM marketplace_pickup_recipe_outputs o JOIN marketplace_pickup_requests r ON r.id=o.request_id
 WHERE o.business_id=b AND o.output_item_id=i AND r.state IN ('REQUESTED','ACKNOWLEDGED')
 AND r.expires_at>clock_timestamp() AND r.stock_hold_expires_at>clock_timestamp())
 $$;
-- Recipe modifications serialize with the same catalog output lock as pickup
-- admission. Prevent changing the recipe even if storefront units are removed.
CREATE FUNCTION marketplace_guard_recipe_definition() RETURNS trigger LANGUAGE plpgsql AS $$
 DECLARE ids uuid[]; b uuid; i uuid;
 BEGIN
  IF TG_OP='INSERT' THEN ids:=ARRAY[NEW.output_item_id]; ELSIF TG_OP='DELETE' THEN ids:=ARRAY[OLD.output_item_id]; ELSE ids:=ARRAY[OLD.output_item_id,NEW.output_item_id]; END IF;
  FOR b,i IN SELECT business_id,id FROM catalog_items WHERE id=ANY(ids) ORDER BY id FOR UPDATE LOOP
   IF marketplace_recipe_output_held(b,i) OR EXISTS(SELECT 1 FROM marketplace_stock_holds h JOIN marketplace_pickup_requests r ON r.id=h.request_id WHERE h.business_id=b AND h.item_id=i AND r.state IN ('REQUESTED','ACKNOWLEDGED') AND r.expires_at>clock_timestamp() AND r.stock_hold_expires_at>clock_timestamp()) THEN
    RAISE EXCEPTION 'Release active pickup holds before changing recipe' USING ERRCODE='23514',CONSTRAINT='marketplace_recipe_basis_guard';
   END IF;
  END LOOP;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
 END $$;
CREATE TRIGGER marketplace_recipe_definition_guard BEFORE INSERT OR UPDATE OR DELETE ON consumption_definitions FOR EACH ROW EXECUTE FUNCTION marketplace_guard_recipe_definition();
CREATE FUNCTION marketplace_guard_recipe_component() RETURNS trigger LANGUAGE plpgsql AS $$
 DECLARE ids uuid[]; b uuid; i uuid;
 BEGIN
  IF TG_OP='INSERT' THEN ids:=ARRAY[NEW.definition_id]; ELSIF TG_OP='DELETE' THEN ids:=ARRAY[OLD.definition_id]; ELSE ids:=ARRAY[OLD.definition_id,NEW.definition_id]; END IF;
  FOR b,i IN SELECT DISTINCT cd.business_id,cd.output_item_id FROM consumption_definitions cd WHERE cd.id=ANY(ids) ORDER BY cd.output_item_id LOOP
   PERFORM id FROM catalog_items WHERE id=i AND business_id=b FOR UPDATE;
   IF marketplace_recipe_output_held(b,i) THEN
    RAISE EXCEPTION 'Release active pickup holds before changing recipe ingredients' USING ERRCODE='23514',CONSTRAINT='marketplace_recipe_basis_guard';
   END IF;
  END LOOP;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
 END $$;
CREATE TRIGGER marketplace_recipe_component_guard BEFORE INSERT OR UPDATE OR DELETE ON consumption_components FOR EACH ROW EXECUTE FUNCTION marketplace_guard_recipe_component();
CREATE FUNCTION marketplace_guard_recipe_output_catalog() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN
  IF (NEW.kind IS DISTINCT FROM OLD.kind OR NEW.stock_unit_code IS DISTINCT FROM OLD.stock_unit_code OR NEW.track_stock IS DISTINCT FROM OLD.track_stock OR NEW.is_active IS DISTINCT FROM OLD.is_active)
   AND marketplace_recipe_output_held(OLD.business_id,OLD.id) THEN
   RAISE EXCEPTION 'Release active pickup holds before changing prepared product' USING ERRCODE='23514',CONSTRAINT='marketplace_recipe_basis_guard';
  END IF;
  RETURN NEW;
 END $$;
CREATE TRIGGER marketplace_recipe_output_catalog_guard BEFORE UPDATE OF kind,stock_unit_code,track_stock,is_active ON catalog_items FOR EACH ROW EXECUTE FUNCTION marketplace_guard_recipe_output_catalog();
COMMIT;
