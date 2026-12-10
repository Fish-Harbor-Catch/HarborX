CREATE TABLE IF NOT EXISTS lot_photos (
 lot_id UUID PRIMARY KEY REFERENCES lots(id) ON DELETE CASCADE,
 version UUID NOT NULL, mime_type TEXT NOT NULL CHECK(mime_type IN ('image/jpeg','image/png','image/webp')),
 content BYTEA NOT NULL CHECK(octet_length(content) BETWEEN 1 AND 5242880)
);
