-- Explicit installation by a schema owner only. The API does not run DDL.
BEGIN;
CREATE SCHEMA IF NOT EXISTS funds_data;
REVOKE ALL ON SCHEMA funds_data FROM PUBLIC;

-- Approval is provisioned independently of the input feed. No implicit grants.
CREATE TABLE IF NOT EXISTS funds_data.permissions (
    code text PRIMARY KEY,
    agreement text NOT NULL CHECK (btrim(agreement) <> ''),
    allowed_fields text[] NOT NULL CHECK (cardinality(allowed_fields) > 0),
    valid_until date NOT NULL
);
CREATE TABLE IF NOT EXISTS funds_data.series (
    code text PRIMARY KEY REFERENCES funds_data.permissions(code),
    agreement text NOT NULL,
    published_fields text[] NOT NULL,
    payload jsonb NOT NULL CHECK (payload->>'code' = code),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS funds_data.imports (
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    digest text NOT NULL,
    observations jsonb NOT NULL
);
CREATE OR REPLACE VIEW funds_data.active AS
SELECT s.payload, p.valid_until, p.allowed_fields
FROM funds_data.series s JOIN funds_data.permissions p USING (code, agreement)
WHERE p.valid_until >= (now() AT TIME ZONE 'UTC')::date
  AND s.published_fields <@ p.allowed_fields;
REVOKE ALL ON ALL TABLES IN SCHEMA funds_data FROM PUBLIC;
COMMIT;
