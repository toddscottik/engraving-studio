-- Immutable confirmed order line bindings (M3.2).
--
-- One order confirmation per (shop_id, order_id) records the complete immutable
-- mapping from merchant order line ids to immutable shopper submissions. Both
-- new tables are append-only. Bindings verify the submitted shop, variant,
-- session and revision through a composite foreign key to shopper_submissions.

ALTER TABLE shopper_submissions
  ADD CONSTRAINT shopper_submissions_binding_scope_unique
  UNIQUE (id, shop_id, variant_id, session_id, revision_id);

CREATE TABLE order_confirmations (
  shop_id text NOT NULL,
  order_id text NOT NULL,
  confirmed_by text NOT NULL,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, order_id),
  CONSTRAINT order_confirmations_order_id_not_blank CHECK (length(btrim(order_id)) > 0),
  CONSTRAINT order_confirmations_confirmed_by_not_blank CHECK (length(btrim(confirmed_by)) > 0),
  CONSTRAINT order_confirmations_shop_fk FOREIGN KEY (shop_id)
    REFERENCES shops(id) ON DELETE RESTRICT
);

CREATE TABLE order_line_bindings (
  shop_id text NOT NULL,
  order_id text NOT NULL,
  order_line_id text NOT NULL,
  submission_id uuid NOT NULL,
  variant_id text NOT NULL,
  session_id uuid NOT NULL,
  revision_id uuid NOT NULL,
  PRIMARY KEY (shop_id, order_id, order_line_id),
  CONSTRAINT order_line_bindings_order_line_id_not_blank CHECK (length(btrim(order_line_id)) > 0),
  CONSTRAINT order_line_bindings_confirmation_fk
    FOREIGN KEY (shop_id, order_id)
    REFERENCES order_confirmations(shop_id, order_id) ON DELETE RESTRICT,
  CONSTRAINT order_line_bindings_submission_fk
    FOREIGN KEY (submission_id, shop_id, variant_id, session_id, revision_id)
    REFERENCES shopper_submissions(id, shop_id, variant_id, session_id, revision_id)
    ON DELETE RESTRICT
);

CREATE INDEX order_line_bindings_submission_idx
  ON order_line_bindings (submission_id, shop_id);

CREATE TRIGGER order_confirmations_append_only
BEFORE UPDATE OR DELETE ON order_confirmations
FOR EACH ROW EXECUTE FUNCTION reject_append_only_mutation();

CREATE TRIGGER order_line_bindings_append_only
BEFORE UPDATE OR DELETE ON order_line_bindings
FOR EACH ROW EXECUTE FUNCTION reject_append_only_mutation();
