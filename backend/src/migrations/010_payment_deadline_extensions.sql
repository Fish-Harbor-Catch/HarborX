CREATE TABLE payment_deadline_extensions (
  id UUID PRIMARY KEY,
  lot_id UUID NOT NULL REFERENCES lots(id),
  previous_deadline TIMESTAMPTZ NOT NULL,
  new_deadline TIMESTAMPTZ NOT NULL CHECK (new_deadline > previous_deadline),
  reason TEXT NOT NULL CHECK (length(trim(reason)) >= 5),
  actor_id UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  request_key UUID NOT NULL UNIQUE
);
CREATE INDEX payment_deadline_extensions_lot_idx ON payment_deadline_extensions(lot_id, created_at);
