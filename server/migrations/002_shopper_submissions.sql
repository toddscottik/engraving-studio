-- Immutable validated shopper submissions.
--
-- A submission is reconstructed from its session's pinned published revision
-- plus permitted shopper edits. It references the pinned revision's immutable
-- assets through revision_id and never creates or mutates asset rows. All
-- validation happens before insert; stored rows are append-only.

ALTER TABLE shopper_sessions
  ADD CONSTRAINT shopper_sessions_submission_scope_unique
  UNIQUE (id, shop_id, variant_id, revision_id);

CREATE TABLE shopper_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id text NOT NULL,
  variant_id text NOT NULL,
  session_id uuid NOT NULL,
  revision_id uuid NOT NULL,
  target_layer_id text NOT NULL,
  name text NOT NULL,
  finish_id text NOT NULL,
  finish jsonb NOT NULL,
  content jsonb NOT NULL,
  content_sha256 text NOT NULL,
  preview jsonb NOT NULL,
  fit jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shopper_submissions_name_length CHECK (char_length(name) BETWEEN 1 AND 128),
  CONSTRAINT shopper_submissions_name_not_blank CHECK (length(btrim(name)) > 0),
  CONSTRAINT shopper_submissions_target_layer_nonempty CHECK (char_length(target_layer_id) > 0),
  CONSTRAINT shopper_submissions_finish_id_not_blank CHECK (length(btrim(finish_id)) > 0),
  CONSTRAINT shopper_submissions_content_hash_format CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT shopper_submissions_finish_object CHECK (
    COALESCE(jsonb_typeof(finish), '') = 'object'
    AND COALESCE(jsonb_typeof(finish -> 'id'), '') = 'string'
    AND finish ->> 'id' = finish_id
  ),
  CONSTRAINT shopper_submissions_content_object CHECK (
    COALESCE(jsonb_typeof(content), '') = 'object'
    AND COALESCE(jsonb_typeof(content -> 'finishId'), '') = 'string'
    AND content ->> 'finishId' = finish_id
  ),
  CONSTRAINT shopper_submissions_preview_object CHECK (COALESCE(jsonb_typeof(preview), '') = 'object'),
  CONSTRAINT shopper_submissions_fit_object CHECK (COALESCE(jsonb_typeof(fit), '') = 'object'),
  CONSTRAINT shopper_submissions_fit_valid CHECK (
    COALESCE(jsonb_typeof(fit -> 'valid'), '') = 'boolean'
    AND (fit -> 'valid') = 'true'::jsonb
  ),
  CONSTRAINT shopper_submissions_session_fk
    FOREIGN KEY (session_id, shop_id, variant_id, revision_id)
    REFERENCES shopper_sessions(id, shop_id, variant_id, revision_id)
    ON DELETE RESTRICT,
  CONSTRAINT shopper_submissions_revision_fk
    FOREIGN KEY (revision_id, shop_id, variant_id)
    REFERENCES published_revisions(id, shop_id, variant_id)
    ON DELETE RESTRICT
);

CREATE INDEX shopper_submissions_scope_idx
  ON shopper_submissions (shop_id, variant_id, session_id, id);

CREATE TRIGGER shopper_submissions_append_only
BEFORE UPDATE OR DELETE ON shopper_submissions
FOR EACH ROW EXECUTE FUNCTION reject_append_only_mutation();
