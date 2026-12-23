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
-- A narrower grant cannot cause older observations to reappear on renewal.
-- Retain the private payload for audit, restrict the publishable subset.
CREATE OR REPLACE FUNCTION funds_data.limit_publication() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(21984, 114);
    UPDATE funds_data.series AS s
    SET published_fields = ARRAY(
        SELECT field FROM unnest(s.published_fields) AS field
        WHERE field = ANY(NEW.allowed_fields) AND NEW.agreement = OLD.agreement
          AND least(OLD.valid_until, NEW.valid_until) >= (now() AT TIME ZONE 'UTC')::date
    ) WHERE code = OLD.code;
    RETURN NEW;
END;
$$;
CREATE OR REPLACE TRIGGER funds_limit_publication
BEFORE UPDATE ON funds_data.permissions
FOR EACH ROW EXECUTE FUNCTION funds_data.limit_publication();

-- Even the read-only role sees only the currently approved subset.
CREATE OR REPLACE VIEW funds_data.active AS
SELECT (
    SELECT jsonb_object_agg(k, CASE WHEN k = 'field_sources'
        THEN (SELECT jsonb_object_agg(field, link) FROM jsonb_each(v) AS links(field,link)
              WHERE field = ANY(visible.fields))
        ELSE v END)
    FROM jsonb_each(s.payload) AS entries(k,v)
    WHERE k IN ('code','manager','name','series','currency','category','as_of','source_url','field_sources')
       OR k = ANY(visible.fields)
       OR CASE k
            WHEN 'nav_date' THEN 'nav'
            WHEN 'mer_date' THEN 'mer_pct'
            WHEN 'management_fee_date' THEN 'management_fee_pct'
            WHEN 'risk_date' THEN 'risk'
            WHEN 'returns_date' THEN 'returns'
            WHEN 'assets_date' THEN 'assets'
          END = ANY(visible.fields)
       OR (k = 'holdings_date' AND visible.fields && ARRAY['holdings','sectors','geography'])
) AS payload, p.valid_until, p.allowed_fields
FROM funds_data.series s JOIN funds_data.permissions p USING (code, agreement)
CROSS JOIN LATERAL (
    SELECT ARRAY(
        SELECT field FROM unnest(s.published_fields) AS field
        WHERE field = ANY(p.allowed_fields)
        AND (field NOT IN ('etf_code','etf_calendar_returns') OR
             ARRAY['etf_code','etf_calendar_returns'] <@ p.allowed_fields)
        AND (field <> 'benchmark_calendar_returns' OR
             ARRAY['benchmark','benchmark_currency'] <@ p.allowed_fields)
    ) AS fields
) visible
WHERE p.valid_until >= (now() AT TIME ZONE 'UTC')::date;
REVOKE ALL ON ALL TABLES IN SCHEMA funds_data FROM PUBLIC;
COMMIT;
