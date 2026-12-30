-- Posts of community sites. They hang under a story, or stand alone on the Community page.
ALTER TABLE sources DROP CONSTRAINT sources_kind_check;
ALTER TABLE sources ADD CONSTRAINT sources_kind_check
    CHECK (kind IN ('news', 'community', 'facts'));

CREATE TABLE discussions (
    source_id     text NOT NULL,
    post_id       text NOT NULL,
    headline      text NOT NULL CHECK (char_length(headline) BETWEEN 1 AND 300),
    -- The article that is discussed. Null for a post that is only text.
    url           text,
    talk_url      text NOT NULL,
    -- Both null for a site that is read by its feed, which gives neither.
    points        integer,
    comments      integer,
    posted_at     timestamptz NOT NULL,
    first_seen_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (source_id, post_id)
);
CREATE INDEX discussions_time ON discussions (posted_at);
