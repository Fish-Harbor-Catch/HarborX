ALTER TABLE payments ADD COLUMN method TEXT NOT NULL DEFAULT 'legacy' CHECK (method IN ('legacy', 'cash', 'bank_transfer'));
ALTER TABLE payments ADD COLUMN request_key UUID UNIQUE;
