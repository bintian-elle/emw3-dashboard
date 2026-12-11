-- Apply to the internal Script Lab database.
CREATE TABLE IF NOT EXISTS script_lab.instagram_topics (
    hashtag text PRIMARY KEY CHECK (char_length(hashtag) BETWEEN 1 AND 100),
    created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO script_lab.instagram_topics (hashtag) VALUES ('bikecommuting') ON CONFLICT DO NOTHING;
GRANT SELECT, INSERT ON script_lab.instagram_topics TO ubuntu;
