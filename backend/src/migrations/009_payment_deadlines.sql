ALTER TABLE lots ADD COLUMN original_payment_due_at TIMESTAMPTZ;
UPDATE lots SET payment_due_at = closed_at + INTERVAL '2 hours'
 WHERE status = 'closed' AND winner_id IS NOT NULL AND payment_due_at IS NULL AND closed_at IS NOT NULL;
UPDATE lots SET original_payment_due_at = payment_due_at
 WHERE status = 'closed' AND winner_id IS NOT NULL AND payment_due_at IS NOT NULL;
