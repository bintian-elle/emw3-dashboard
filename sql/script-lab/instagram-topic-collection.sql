ALTER TABLE script_lab.instagram_topics
    ADD COLUMN IF NOT EXISTS collection_requested_at timestamptz,
    ADD COLUMN IF NOT EXISTS collection_status text;
GRANT UPDATE, DELETE ON script_lab.instagram_topics TO ubuntu;
GRANT DELETE ON script_lab.trend_references TO ubuntu;

CREATE OR REPLACE FUNCTION script_lab.delete_instagram_topic_data() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM script_lab.trend_references
    WHERE item->>'source' = 'instagram' AND item->>'hashtag' = '#' || OLD.hashtag;
    RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS instagram_topic_delete_data ON script_lab.instagram_topics;
CREATE TRIGGER instagram_topic_delete_data AFTER DELETE ON script_lab.instagram_topics
FOR EACH ROW EXECUTE FUNCTION script_lab.delete_instagram_topic_data();
