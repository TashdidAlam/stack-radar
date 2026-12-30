-- Step 6 of 2.0: what a CVE record, or else GitHub's advisories, say about fixed versions.
CREATE TABLE fixes (
    cve            text PRIMARY KEY,
    -- From the CVE record. Null until it was read, and if it has no score.
    score          double precision,
    record         jsonb,
    rejected       boolean NOT NULL DEFAULT false,
    -- Set once the record or the advisories name a fixed version.
    fixed          boolean NOT NULL DEFAULT false,
    advisory       jsonb,
    advisory_url   text,
    record_read_at timestamptz,
    record_next    timestamptz NOT NULL DEFAULT 'epoch',
    advisory_next  timestamptz NOT NULL DEFAULT 'epoch'
);
INSERT INTO fixes (cve) SELECT cve FROM cve_facts;
