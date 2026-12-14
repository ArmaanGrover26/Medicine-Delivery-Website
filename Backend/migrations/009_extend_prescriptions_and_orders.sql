-- Migration 009: Extend prescriptions table with AI extraction/overview fields and link orders
ALTER TABLE prescriptions
  ADD COLUMN IF NOT EXISTS file_hash            VARCHAR(64),
  ADD COLUMN IF NOT EXISTS mime_type            VARCHAR(100),
  ADD COLUMN IF NOT EXISTS user_notes           TEXT,
  ADD COLUMN IF NOT EXISTS language             VARCHAR(10)   DEFAULT 'en',
  ADD COLUMN IF NOT EXISTS is_valid_rx          BOOLEAN       DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS validation_notes     JSONB         DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS doctor_name          VARCHAR(255),
  ADD COLUMN IF NOT EXISTS clinic_name          VARCHAR(255),
  ADD COLUMN IF NOT EXISTS prescription_date    VARCHAR(100),
  ADD COLUMN IF NOT EXISTS disease_overview     JSONB,
  ADD COLUMN IF NOT EXISTS extracted_medicines  JSONB         DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS interaction_warnings JSONB         DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS pharmacist_notes     TEXT,
  ADD COLUMN IF NOT EXISTS reviewed_by          INTEGER       REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reviewed_at          TIMESTAMP;

CREATE INDEX IF NOT EXISTS idx_prescriptions_file_hash ON prescriptions(file_hash);
CREATE INDEX IF NOT EXISTS idx_prescriptions_status    ON prescriptions(status);

-- Link orders to an uploaded prescription when Rx medicines are ordered
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS prescription_id INTEGER REFERENCES prescriptions(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_orders_prescription_id ON orders(prescription_id);
