\set ON_ERROR_STOP on
BEGIN;

DO $$ BEGIN
  IF current_database() <> 'emw3_script_lab_internal' THEN
    RAISE EXCEPTION 'Grok jobs belong to the internal Script Lab database';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS script_lab.script_jobs (
  id uuid PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('script', 'storyboard', 'plan', 'persona', 'video_example')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'failed')),
  requested_by text NOT NULL,
  params jsonb NOT NULL,
  result jsonb,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON script_lab.script_jobs TO ubuntu;

ALTER TABLE script_lab.video_jobs DROP CONSTRAINT IF EXISTS video_jobs_status_check;
ALTER TABLE script_lab.video_jobs ADD CONSTRAINT video_jobs_status_check
  CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled', 'grok_pending'));
-- The broader kind constraint preserves old task records.
CREATE OR REPLACE FUNCTION script_lab.start_grok_job(job_id uuid, job_kind text, actor text, actor_name text, packet jsonb)
RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  IF job_kind IS DISTINCT FROM 'script' THEN RETURN false; END IF;

  INSERT INTO script_lab.script_jobs (id,kind,requested_by,params) VALUES (job_id,job_kind,actor,packet)
  ON CONFLICT (id) DO NOTHING;
  IF NOT FOUND THEN RETURN false; END IF;

  INSERT INTO script_lab.video_jobs (id,project_slug,batch_id,mode,status,stage,requested_by,requested_name,payload,total,started_at)
  VALUES (job_id,packet->>'project_id',(packet->>'batch_id')::uuid,job_kind,'grok_pending','grok_pending',
    actor,actor_name,packet,(packet->>'output_count')::integer,now());
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION script_lab.finish_grok_job(job_id uuid, failure text, artifact jsonb, stop_actor text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  UPDATE script_lab.script_jobs SET status=CASE WHEN failure IS NULL THEN 'done' ELSE 'failed' END,
    result=artifact, error=failure, updated_at=now()
  WHERE id=job_id AND kind='script' AND status='pending'
    AND (stop_actor IS NULL OR lower(requested_by)=lower(stop_actor));
  IF NOT FOUND THEN RETURN false; END IF;

  UPDATE script_lab.video_jobs SET
    status=CASE WHEN stop_actor IS NOT NULL THEN 'cancelled' WHEN failure IS NULL THEN 'completed' ELSE 'failed' END,
    stage=CASE WHEN stop_actor IS NOT NULL THEN 'cancelled' WHEN failure IS NULL THEN 'completed' ELSE 'failed' END,
    processed=CASE WHEN failure IS NULL THEN total ELSE processed END, result=artifact,
    error_code=CASE WHEN failure IS NOT NULL AND stop_actor IS NULL THEN 'grok_failed' END, finished_at=now()
  WHERE id=job_id AND status='grok_pending';
  RETURN true;
END $$;

REVOKE EXECUTE ON FUNCTION script_lab.start_grok_job(uuid,text,text,text,jsonb),
  script_lab.finish_grok_job(uuid,text,jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION script_lab.start_grok_job(uuid,text,text,text,jsonb),
  script_lab.finish_grok_job(uuid,text,jsonb,text) TO ubuntu;
COMMIT;
