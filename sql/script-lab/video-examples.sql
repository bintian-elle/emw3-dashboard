\set ON_ERROR_STOP on
BEGIN;
CREATE TABLE IF NOT EXISTS script_lab.video_examples (
  project_slug text NOT NULL REFERENCES script_lab.projects(slug),
  video_id text NOT NULL CHECK (video_id ~ '^[A-Za-z0-9_-]{11}$'),
  details jsonb NOT NULL,
  PRIMARY KEY (project_slug, video_id)
);
GRANT SELECT ON script_lab.video_examples TO ubuntu;
COMMIT;
