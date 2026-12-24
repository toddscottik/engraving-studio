-- Versioned merchant publication storage.
--
-- Physical dimensions and provenance stay inside `content` as JSON in the
-- editor's millimetre representation. Draft/authoring remains local; the
-- service only stores reviews and immutable published snapshots.

CREATE TABLE shops (
  id text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shops_id_not_blank CHECK (length(btrim(id)) > 0)
);

CREATE TABLE variants (
  shop_id text NOT NULL,
  id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, id),
  CONSTRAINT variants_id_not_blank CHECK (length(btrim(id)) > 0),
  CONSTRAINT variants_shop_fk FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE RESTRICT
);

-- Content-addressed, append-only exact bytes scoped to one shop. A digest
-- identifies bytes only; media type and asset name are per-reference metadata on
-- review_assets/revision_assets sealed by the immutable parent maps. Font bytes
-- and generic attachments with the same digest can therefore coexist without
-- first-writer media-type conflicts.
CREATE TABLE assets (
  shop_id text NOT NULL,
  sha256 text NOT NULL,
  bytes bytea NOT NULL,
  byte_length integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, sha256),
  CONSTRAINT assets_sha256_format CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT assets_length_matches CHECK (byte_length = octet_length(bytes)),
  CONSTRAINT assets_shop_fk FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE RESTRICT
);

-- Server-owned records that a person reviewed an exact content hash and asset
-- manifest for one shop and variant. Both digests are SHA-256 hex strings.
CREATE TABLE variant_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id text NOT NULL,
  variant_id text NOT NULL,
  content_sha256 text NOT NULL,
  assets_sha256 text NOT NULL,
  manifest jsonb NOT NULL,
  media_types jsonb NOT NULL,
  reviewer text NOT NULL,
  note text,
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT variant_reviews_scope_unique UNIQUE (id, shop_id, variant_id),
  CONSTRAINT variant_reviews_content_hash_format CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT variant_reviews_assets_hash_format CHECK (assets_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT variant_reviews_manifest_object CHECK (jsonb_typeof(manifest) = 'object'),
  CONSTRAINT variant_reviews_media_types_object CHECK (jsonb_typeof(media_types) = 'object'),
  CONSTRAINT variant_reviews_reviewer_not_blank CHECK (length(btrim(reviewer)) > 0),
  CONSTRAINT variant_reviews_variant_fk FOREIGN KEY (shop_id, variant_id)
    REFERENCES variants(shop_id, id) ON DELETE RESTRICT
);

CREATE TABLE review_assets (
  review_id uuid NOT NULL,
  shop_id text NOT NULL,
  variant_id text NOT NULL,
  asset_name text NOT NULL,
  asset_sha256 text NOT NULL,
  media_type text NOT NULL,
  PRIMARY KEY (review_id, asset_name),
  CONSTRAINT review_assets_name_not_blank CHECK (length(btrim(asset_name)) > 0),
  CONSTRAINT review_assets_sha256_format CHECK (asset_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT review_assets_media_type_not_blank CHECK (length(btrim(media_type)) > 0),
  CONSTRAINT review_assets_review_fk FOREIGN KEY (review_id, shop_id, variant_id)
    REFERENCES variant_reviews(id, shop_id, variant_id) ON DELETE RESTRICT,
  CONSTRAINT review_assets_asset_fk FOREIGN KEY (shop_id, asset_sha256)
    REFERENCES assets(shop_id, sha256) ON DELETE RESTRICT
);

-- Immutable published presets. A revision may only be inserted for its own
-- shop/variant and for a review whose content and asset digests match exactly.
CREATE TABLE published_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id text NOT NULL,
  variant_id text NOT NULL,
  review_id uuid NOT NULL,
  content jsonb NOT NULL,
  content_sha256 text NOT NULL,
  assets_sha256 text NOT NULL,
  manifest jsonb NOT NULL,
  media_types jsonb NOT NULL,
  published_by text NOT NULL,
  published_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT published_revisions_scope_unique UNIQUE (id, shop_id, variant_id),
  CONSTRAINT published_revisions_content_object CHECK (jsonb_typeof(content) = 'object'),
  CONSTRAINT published_revisions_content_hash_format CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT published_revisions_assets_hash_format CHECK (assets_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT published_revisions_manifest_object CHECK (jsonb_typeof(manifest) = 'object'),
  CONSTRAINT published_revisions_media_types_object CHECK (jsonb_typeof(media_types) = 'object'),
  CONSTRAINT published_revisions_published_by_not_blank CHECK (length(btrim(published_by)) > 0),
  CONSTRAINT published_revisions_variant_fk FOREIGN KEY (shop_id, variant_id)
    REFERENCES variants(shop_id, id) ON DELETE RESTRICT,
  CONSTRAINT published_revisions_review_fk FOREIGN KEY (review_id, shop_id, variant_id)
    REFERENCES variant_reviews(id, shop_id, variant_id) ON DELETE RESTRICT
);

CREATE INDEX published_revisions_scope_idx ON published_revisions (shop_id, variant_id);

CREATE TABLE revision_assets (
  revision_id uuid NOT NULL,
  shop_id text NOT NULL,
  variant_id text NOT NULL,
  asset_name text NOT NULL,
  asset_sha256 text NOT NULL,
  media_type text NOT NULL,
  PRIMARY KEY (revision_id, asset_name),
  CONSTRAINT revision_assets_name_not_blank CHECK (length(btrim(asset_name)) > 0),
  CONSTRAINT revision_assets_sha256_format CHECK (asset_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT revision_assets_media_type_not_blank CHECK (length(btrim(media_type)) > 0),
  CONSTRAINT revision_assets_revision_fk FOREIGN KEY (revision_id, shop_id, variant_id)
    REFERENCES published_revisions(id, shop_id, variant_id) ON DELETE RESTRICT,
  CONSTRAINT revision_assets_asset_fk FOREIGN KEY (shop_id, asset_sha256)
    REFERENCES assets(shop_id, sha256) ON DELETE RESTRICT
);

-- One current revision per shop and variant. Publishing changes this pointer
-- atomically in the same transaction that inserts the new revision.
CREATE TABLE published_variants (
  shop_id text NOT NULL,
  variant_id text NOT NULL,
  current_revision_id uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, variant_id),
  CONSTRAINT published_variants_variant_fk FOREIGN KEY (shop_id, variant_id)
    REFERENCES variants(shop_id, id) ON DELETE RESTRICT,
  CONSTRAINT published_variants_revision_fk FOREIGN KEY (current_revision_id, shop_id, variant_id)
    REFERENCES published_revisions(id, shop_id, variant_id) ON DELETE RESTRICT
);

-- Sessions pin the revision they opened. New sessions read the current pointer;
-- existing sessions keep their original shop, variant and revision.
CREATE TABLE shopper_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id text NOT NULL,
  variant_id text NOT NULL,
  revision_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shopper_sessions_variant_fk FOREIGN KEY (shop_id, variant_id)
    REFERENCES variants(shop_id, id) ON DELETE RESTRICT,
  CONSTRAINT shopper_sessions_revision_fk FOREIGN KEY (revision_id, shop_id, variant_id)
    REFERENCES published_revisions(id, shop_id, variant_id) ON DELETE RESTRICT
);

CREATE INDEX shopper_sessions_scope_idx ON shopper_sessions (shop_id, variant_id, revision_id);

CREATE FUNCTION reject_append_only_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only; % is not allowed', TG_TABLE_NAME::text, lower(TG_OP)
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER assets_append_only
BEFORE UPDATE OR DELETE ON assets
FOR EACH ROW EXECUTE FUNCTION reject_append_only_mutation();

CREATE TRIGGER variant_reviews_append_only
BEFORE UPDATE OR DELETE ON variant_reviews
FOR EACH ROW EXECUTE FUNCTION reject_append_only_mutation();

CREATE TRIGGER review_assets_append_only
BEFORE UPDATE OR DELETE ON review_assets
FOR EACH ROW EXECUTE FUNCTION reject_append_only_mutation();

CREATE TRIGGER published_revisions_append_only
BEFORE UPDATE OR DELETE ON published_revisions
FOR EACH ROW EXECUTE FUNCTION reject_append_only_mutation();

CREATE TRIGGER revision_assets_append_only
BEFORE UPDATE OR DELETE ON revision_assets
FOR EACH ROW EXECUTE FUNCTION reject_append_only_mutation();

-- Validate the sealed reference maps themselves before any child rows exist:
-- manifest maps asset name -> lowercase SHA-256 digest, media_types maps the exact
-- same asset names -> non-blank media type. Both maps are immutable parent data.
CREATE FUNCTION validate_reference_maps() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  manifest_count integer;
  media_count integer;
  item record;
BEGIN
  IF jsonb_typeof(NEW.manifest) <> 'object' OR jsonb_typeof(NEW.media_types) <> 'object' THEN
    RAISE EXCEPTION 'Asset manifest and media_types must be JSON objects'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT count(*) INTO manifest_count FROM jsonb_object_keys(NEW.manifest);
  SELECT count(*) INTO media_count FROM jsonb_object_keys(NEW.media_types);
  IF manifest_count <> media_count THEN
    RAISE EXCEPTION 'Asset manifest and media_types must have identical entries'
      USING ERRCODE = 'check_violation';
  END IF;
  FOR item IN SELECT key, value FROM jsonb_each(NEW.manifest) LOOP
    IF jsonb_typeof(item.value) <> 'string'
       OR item.value #>> '{}' !~ '^[0-9a-f]{64}$' THEN
      RAISE EXCEPTION 'Asset manifest digest for % must be lowercase SHA-256 hex', item.key
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT (NEW.media_types ? item.key)
       OR jsonb_typeof(NEW.media_types -> item.key) <> 'string'
       OR length(btrim(NEW.media_types ->> item.key)) = 0 THEN
      RAISE EXCEPTION 'Asset reference media type for % is missing or blank', item.key
        USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER variant_reviews_reference_maps_valid
BEFORE INSERT ON variant_reviews
FOR EACH ROW EXECUTE FUNCTION validate_reference_maps();

CREATE TRIGGER published_revisions_reference_maps_valid
BEFORE INSERT ON published_revisions
FOR EACH ROW EXECUTE FUNCTION validate_reference_maps();

-- Seal review/revision asset membership against the immutable parent maps.
-- A child row must name an entry with the exact digest and media type from its
-- parent; most importantly, first-writer media metadata never constrains later
-- references with the same bytes/digest. The deferred completeness triggers
-- below require every parent entry to exist when the transaction commits and
-- reject any late same-scope INSERT.
CREATE FUNCTION review_assets_match_manifest() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  expected_manifest jsonb;
  expected_media_types jsonb;
BEGIN
  SELECT manifest, media_types INTO expected_manifest, expected_media_types
    FROM variant_reviews
   WHERE id = NEW.review_id
     AND shop_id = NEW.shop_id
     AND variant_id = NEW.variant_id;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF NOT (expected_manifest ? NEW.asset_name)
     OR expected_manifest ->> NEW.asset_name IS DISTINCT FROM NEW.asset_sha256
     OR expected_media_types ->> NEW.asset_name IS DISTINCT FROM NEW.media_type THEN
    RAISE EXCEPTION 'Review asset % must match the exact sealed review manifest and media_types', NEW.asset_name
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER review_assets_match_manifest
BEFORE INSERT ON review_assets
FOR EACH ROW EXECUTE FUNCTION review_assets_match_manifest();

CREATE FUNCTION revision_assets_match_manifest() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  expected_manifest jsonb;
  expected_media_types jsonb;
BEGIN
  SELECT manifest, media_types INTO expected_manifest, expected_media_types
    FROM published_revisions
   WHERE id = NEW.revision_id
     AND shop_id = NEW.shop_id
     AND variant_id = NEW.variant_id;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF NOT (expected_manifest ? NEW.asset_name)
     OR expected_manifest ->> NEW.asset_name IS DISTINCT FROM NEW.asset_sha256
     OR expected_media_types ->> NEW.asset_name IS DISTINCT FROM NEW.media_type THEN
    RAISE EXCEPTION 'Revision asset % must match the exact sealed revision manifest and media_types', NEW.asset_name
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER revision_assets_match_manifest
BEFORE INSERT ON revision_assets
FOR EACH ROW EXECUTE FUNCTION revision_assets_match_manifest();

CREATE FUNCTION enforce_review_manifest_complete() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  target_id uuid;
  expected_manifest jsonb;
  expected_media_types jsonb;
  expected_count integer;
  actual_count integer;
  mismatched_count integer;
BEGIN
  IF TG_TABLE_NAME = 'variant_reviews' THEN
    target_id := NEW.id;
    expected_manifest := NEW.manifest;
    expected_media_types := NEW.media_types;
  ELSE
    target_id := NEW.review_id;
    SELECT manifest, media_types INTO expected_manifest, expected_media_types
      FROM variant_reviews
     WHERE id = target_id;
  END IF;
  SELECT count(*) INTO actual_count FROM review_assets WHERE review_id = target_id;
  SELECT count(*) INTO mismatched_count
    FROM review_assets ra
   WHERE ra.review_id = target_id
     AND (NOT (expected_manifest ? ra.asset_name)
          OR expected_manifest ->> ra.asset_name IS DISTINCT FROM ra.asset_sha256
          OR NOT (expected_media_types ? ra.asset_name)
          OR expected_media_types ->> ra.asset_name IS DISTINCT FROM ra.media_type);
  SELECT count(*) INTO expected_count FROM jsonb_object_keys(expected_manifest);
  IF actual_count <> expected_count OR mismatched_count <> 0 THEN
    RAISE EXCEPTION 'Review assets do not exactly match the sealed review manifest and media_types'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER variant_reviews_manifest_complete
AFTER INSERT ON variant_reviews
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_review_manifest_complete();

CREATE CONSTRAINT TRIGGER review_assets_manifest_complete
AFTER INSERT ON review_assets
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_review_manifest_complete();

CREATE FUNCTION enforce_revision_manifest_complete() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  target_id uuid;
  expected_manifest jsonb;
  expected_media_types jsonb;
  expected_count integer;
  actual_count integer;
  mismatched_count integer;
BEGIN
  IF TG_TABLE_NAME = 'published_revisions' THEN
    target_id := NEW.id;
    expected_manifest := NEW.manifest;
    expected_media_types := NEW.media_types;
  ELSE
    target_id := NEW.revision_id;
    SELECT manifest, media_types INTO expected_manifest, expected_media_types
      FROM published_revisions
     WHERE id = target_id;
  END IF;
  SELECT count(*) INTO actual_count FROM revision_assets WHERE revision_id = target_id;
  SELECT count(*) INTO mismatched_count
    FROM revision_assets ra
   WHERE ra.revision_id = target_id
     AND (NOT (expected_manifest ? ra.asset_name)
          OR expected_manifest ->> ra.asset_name IS DISTINCT FROM ra.asset_sha256
          OR NOT (expected_media_types ? ra.asset_name)
          OR expected_media_types ->> ra.asset_name IS DISTINCT FROM ra.media_type);
  SELECT count(*) INTO expected_count FROM jsonb_object_keys(expected_manifest);
  IF actual_count <> expected_count OR mismatched_count <> 0 THEN
    RAISE EXCEPTION 'Revision assets do not exactly match the sealed revision manifest and media_types'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER published_revisions_manifest_complete
AFTER INSERT ON published_revisions
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_revision_manifest_complete();

CREATE CONSTRAINT TRIGGER revision_assets_manifest_complete
AFTER INSERT ON revision_assets
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_revision_manifest_complete();

CREATE FUNCTION published_revisions_match_review() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  review_content text;
  review_assets text;
  review_manifest jsonb;
  review_media_types jsonb;
BEGIN
  SELECT content_sha256, assets_sha256, manifest, media_types
    INTO review_content, review_assets, review_manifest, review_media_types
    FROM variant_reviews
   WHERE id = NEW.review_id
     AND shop_id = NEW.shop_id
     AND variant_id = NEW.variant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Published revision requires a review for the same shop and variant'
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF NEW.content_sha256 <> review_content
     OR NEW.assets_sha256 <> review_assets
     OR NEW.manifest IS DISTINCT FROM review_manifest
     OR NEW.media_types IS DISTINCT FROM review_media_types THEN
    RAISE EXCEPTION 'Published revision must match the exact content, assets and reference media types of its review'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER published_revisions_match_review
BEFORE INSERT ON published_revisions
FOR EACH ROW EXECUTE FUNCTION published_revisions_match_review();

CREATE FUNCTION reject_shopper_session_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Shopper session % is pinned to its shop, variant and revision', OLD.id::text
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER shopper_sessions_pinned
BEFORE UPDATE ON shopper_sessions
FOR EACH ROW EXECUTE FUNCTION reject_shopper_session_update();
