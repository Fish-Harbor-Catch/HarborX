ALTER TABLE lots DROP CONSTRAINT lots_status_check;
ALTER TABLE lots ADD CONSTRAINT lots_status_check
 CHECK(status IN ('pending','scheduled','live','closed','cancelled','unsold','rejected'));
