CREATE TABLE harbor_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  commission_rate NUMERIC(5,2) NOT NULL CHECK (commission_rate BETWEEN 0 AND 100)
);
