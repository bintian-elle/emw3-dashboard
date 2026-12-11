\set ON_ERROR_STOP on
BEGIN;

DO $$
BEGIN
  IF current_database() <> 'emw3_script_lab_internal' THEN
    RAISE EXCEPTION 'Video example imports belong to the internal Script Lab database';
  END IF;
END;
$$;

ALTER TABLE script_lab.video_examples
  ADD COLUMN IF NOT EXISTS analysis_status text NOT NULL DEFAULT 'completed'
    CHECK (analysis_status IN ('queued', 'running', 'completed', 'failed')),
  ADD COLUMN IF NOT EXISTS analysis_queued_at timestamptz,
  ADD COLUMN IF NOT EXISTS analysis_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS analysis_claim uuid,
  ADD COLUMN IF NOT EXISTS analysis_error text;

GRANT INSERT, UPDATE ON script_lab.video_examples TO ubuntu;

CREATE OR REPLACE FUNCTION script_lab.submit_video_example(source_id text, submitted_by text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  case_title jsonb;
BEGIN
  INSERT INTO script_lab.video_examples (project_slug, video_id, details, analysis_status, analysis_queued_at)
  VALUES ('biceek', source_id, jsonb_build_object(
    'youtubeId', source_id,
    'title', jsonb_build_array('YouTube · ' || source_id, 'YouTube · ' || source_id),
    'performance', NULL
  ), 'queued', now())
  ON CONFLICT (project_slug, video_id) DO NOTHING;

  SELECT details -> 'title' INTO STRICT case_title
  FROM script_lab.video_examples WHERE project_slug = 'biceek' AND video_id = source_id FOR UPDATE;

  UPDATE script_lab.video_examples
  SET analysis_status = 'queued', analysis_queued_at = now(), analysis_started_at = NULL,
      analysis_claim = NULL, analysis_error = NULL
  WHERE project_slug = 'biceek' AND video_id = source_id AND analysis_status = 'failed';

  IF (SELECT decision FROM script_lab.script_reviews
      WHERE project_slug = 'biceek' AND batch_id = 'example:biceek-google-video' AND script_id = source_id
      ORDER BY id DESC LIMIT 1) IS DISTINCT FROM 'approved' THEN
    INSERT INTO script_lab.script_reviews
      (project_slug, batch_id, script_id, script_revision, decision, note, actor_scope, actor_email)
    VALUES ('biceek', 'example:biceek-google-video', source_id,
      encode(sha256(convert_to(source_id, 'UTF8')), 'hex'), 'approved', case_title::text, 'internal', submitted_by);
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION script_lab.submit_video_example(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION script_lab.submit_video_example(text, text) TO ubuntu;

COMMIT;
