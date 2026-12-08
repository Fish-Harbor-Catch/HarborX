ALTER TABLE users ADD COLUMN auction_operator BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users ADD CONSTRAINT users_operator_admin CHECK (NOT auction_operator OR role = 'admin');
CREATE UNIQUE INDEX users_single_auction_operator ON users (auction_operator) WHERE auction_operator = TRUE;
