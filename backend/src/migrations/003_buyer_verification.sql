ALTER TABLE users
ADD COLUMN verification_status TEXT NOT NULL
DEFAULT 'pending'
CHECK (
    verification_status IN (
        'pending',
        'verified',
        'rejected'
    )
);

UPDATE users
SET verification_status = CASE
    WHEN verified = TRUE THEN 'verified'
    ELSE 'pending'
END;

ALTER TABLE users
ADD CONSTRAINT users_verification_consistency
CHECK (
    verified = (verification_status = 'verified')
);
