CREATE TABLE payment_corrections (
  sequence_no BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
  id UUID PRIMARY KEY,
  payment_id UUID NOT NULL REFERENCES payments(id),
  previous_amount NUMERIC(14,2) NOT NULL CHECK (previous_amount >= 0),
  corrected_amount NUMERIC(14,2) NOT NULL CHECK (corrected_amount >= 0),
  reason TEXT NOT NULL CHECK (length(trim(reason)) >= 5),
  actor_id UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  request_key UUID NOT NULL UNIQUE
);
CREATE INDEX payment_corrections_payment_idx ON payment_corrections(payment_id, sequence_no DESC);
