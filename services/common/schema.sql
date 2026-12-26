-- One row per news feed and per fact source.
CREATE TABLE sources (
    id              text PRIMARY KEY,
    name            text NOT NULL,
    kind            text NOT NULL CHECK (kind IN ('news', 'facts')),
    topic           text,
    active          boolean NOT NULL DEFAULT true,
    state           text NOT NULL DEFAULT 'waiting' CHECK (state IN ('ok', 'failed', 'waiting')),
    failure         text,
    last_success_at timestamptz,
    last_attempt_at timestamptz,
    -- Nobody asks this source before this time.
    not_before      timestamptz NOT NULL DEFAULT 'epoch',
    etag            text,
    last_modified   text
);

-- The items, and with pending_since the queue of the matcher.
CREATE TABLE items (
    id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    source_id     text NOT NULL,
    feed_key      text NOT NULL,
    topic         text NOT NULL,
    headline      text NOT NULL CHECK (char_length(headline) BETWEEN 1 AND 300),
    snippet       text NOT NULL CHECK (char_length(snippet) <= 200),
    url           text NOT NULL,
    feed_date     timestamptz,
    published_at  timestamptz,
    first_seen_at timestamptz NOT NULL DEFAULT now(),
    item_time     timestamptz GENERATED ALWAYS AS (coalesce(published_at, first_seen_at)) STORED,
    -- Every CVE number in the text the feed sent, and those in headline or snippet.
    cves          text[] NOT NULL DEFAULT '{}',
    shown_cves    text[] NOT NULL DEFAULT '{}',
    -- Filled by the matcher.
    tools         text[] NOT NULL DEFAULT '{}',
    words         text[] NOT NULL DEFAULT '{}',
    numbers       text[] NOT NULL DEFAULT '{}',
    story_id      uuid,
    pending_since timestamptz DEFAULT now(),
    retry_at      timestamptz NOT NULL DEFAULT now(),
    UNIQUE (source_id, feed_key)
);
CREATE INDEX items_queue ON items ((story_id IS NULL), retry_at, id) WHERE pending_since IS NOT NULL;
CREATE INDEX items_corrected ON items (retry_at)
    WHERE pending_since IS NOT NULL AND story_id IS NOT NULL;
CREATE INDEX items_story ON items (story_id);
CREATE INDEX items_time ON items (item_time);
CREATE INDEX items_shown_cves ON items (shown_cves) WHERE shown_cves <> '{}';
CREATE INDEX items_words ON items USING gin (words);

CREATE TABLE cve_facts (
    cve       text PRIMARY KEY,
    score     double precision,
    epss      double precision,
    nvd_next  timestamptz NOT NULL DEFAULT 'epoch',
    epss_next timestamptz NOT NULL DEFAULT 'epoch'
);

-- The CISA list as last read.
CREATE TABLE kev (
    cve   text PRIMARY KEY,
    added date
);

CREATE TABLE releases (
    tool_id    text PRIMARY KEY,
    versions   jsonb NOT NULL,
    checked_at timestamptz NOT NULL
);
