\set ON_ERROR_STOP on
BEGIN;

DO $$
BEGIN
  IF current_database() <> 'emw3_script_lab_internal' THEN
    RAISE EXCEPTION 'Video example imports belong to the internal Script Lab database';
  END IF;
END;
$$;

ALTER TABLE script_lab.video_examples DROP CONSTRAINT IF EXISTS video_examples_video_id_check;
ALTER TABLE script_lab.video_examples ADD CONSTRAINT video_examples_video_id_check CHECK (
  video_id ~ '^([A-Za-z0-9_-]{11}|(tiktok|tiktok-top-ad):[0-9]{15,24}|instagram:[A-Za-z0-9_-]{5,24})$'
);

CREATE OR REPLACE FUNCTION script_lab.submit_video_example(source_id text, source jsonb, submitted_by text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  case_title jsonb;
  source_label text;
BEGIN
  source_label := CASE source->>'platform' WHEN 'youtube' THEN 'YouTube'
    WHEN 'tiktok' THEN 'TikTok' WHEN 'tiktok-top-ad' THEN 'TikTok Top Ads' WHEN 'instagram' THEN 'Instagram' END;
  IF source_label IS NULL OR source->>'key' IS DISTINCT FROM source_id
      OR length(coalesce(source->>'id', '')) = 0 OR coalesce(source->>'url', '') NOT LIKE 'https://%' THEN
    RAISE EXCEPTION 'Invalid video source';
  END IF;
  case_title := to_jsonb(array_fill(source_label || ' · ' || (source->>'id'), ARRAY[2]));

  INSERT INTO script_lab.video_examples (project_slug, video_id, details, analysis_status, analysis_queued_at)
  VALUES ('biceek', source_id, jsonb_build_object('source', source, 'title', case_title, 'performance', NULL), 'queued', now())
  ON CONFLICT (project_slug, video_id) DO NOTHING;

  SELECT details->'title' INTO STRICT case_title FROM script_lab.video_examples
  WHERE project_slug='biceek' AND video_id=source_id FOR UPDATE;

  UPDATE script_lab.video_examples
  SET analysis_status='queued', analysis_queued_at=now(), analysis_started_at=NULL, analysis_claim=NULL, analysis_error=NULL,
      details=details || jsonb_build_object('source', source)
  WHERE project_slug='biceek' AND video_id=source_id AND analysis_status='failed';

  IF (SELECT decision FROM script_lab.script_reviews
      WHERE project_slug='biceek' AND batch_id='example:biceek-google-video' AND script_id=source_id
      ORDER BY id DESC LIMIT 1) IS DISTINCT FROM 'approved' THEN
    INSERT INTO script_lab.script_reviews
      (project_slug, batch_id, script_id, script_revision, decision, note, actor_scope, actor_email)
    VALUES ('biceek', 'example:biceek-google-video', source_id, encode(sha256(convert_to(source_id,'UTF8')), 'hex'),
      'approved', case_title::text, 'internal', submitted_by);
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION script_lab.submit_video_example(text, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION script_lab.submit_video_example(text, jsonb, text) TO ubuntu;
COMMIT;
