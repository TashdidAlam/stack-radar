-- Step 5 of 2.0: incidents of status pages and notices about services that are switched off.
ALTER TABLE sources DROP CONSTRAINT sources_kind_check;
ALTER TABLE sources ADD CONSTRAINT sources_kind_check
    CHECK (kind IN ('news', 'community', 'status', 'facts'));

-- What each status page said when it was last read.
CREATE TABLE incidents (
    source_id   text NOT NULL,
    incident_id text NOT NULL,
    title       text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 300),
    url         text NOT NULL,
    note        text NOT NULL CHECK (char_length(note) <= 200),
    state       text NOT NULL CHECK (state IN ('open', 'planned', 'resolved')),
    -- Null if the page doesn't say.
    started_at  timestamptz,
    updated_at  timestamptz NOT NULL,
    PRIMARY KEY (source_id, incident_id)
);

CREATE TABLE notices (
    source_id    text NOT NULL,
    feed_key     text NOT NULL,
    headline     text NOT NULL CHECK (char_length(headline) BETWEEN 1 AND 300),
    url          text NOT NULL,
    -- The day the notice names. Null if it names none.
    ends_on      date,
    published_at timestamptz,
    tools        text[] NOT NULL DEFAULT '{}',
    PRIMARY KEY (source_id, feed_key)
);

-- Ask these two for their whole list again, not only for what changed.
UPDATE sources SET etag = NULL, last_modified = NULL, not_before = 'epoch'
WHERE id IN ('azure-updates', 'databricks-releases');
