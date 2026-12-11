\set ON_ERROR_STOP on
BEGIN;
CREATE OR REPLACE FUNCTION script_lab.can_delete_video_candidate(actor text, owner_email text)
RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT coalesce(nullif(lower(btrim(actor)), '') IN (
    lower(btrim(owner_email)), 'bintian.feng@elle-media.com'
  ), false);
$$;
REVOKE ALL ON FUNCTION script_lab.can_delete_video_candidate(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION script_lab.can_delete_video_candidate(text,text) TO ubuntu;

CREATE OR REPLACE FUNCTION script_lab.delete_video_candidates(
  target_batch uuid, script_ids jsonb, actor text, public_view boolean
)
RETURNS TABLE (removed jsonb, remaining integer, first_script_id text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  batch script_lab.video_jobs%ROWTYPE;
  removed_ids text[];
  kept jsonb;
  updated_result jsonb;
BEGIN
  IF nullif(btrim(actor), '') IS NULL OR jsonb_typeof(script_ids) IS DISTINCT FROM 'array' THEN RETURN; END IF;

  SELECT j.* INTO batch FROM script_lab.video_jobs j
  JOIN script_lab.projects p ON p.slug=j.project_slug
  WHERE j.project_slug='biceek' AND j.batch_id=target_batch AND j.mode='script'
    AND j.status='completed' AND script_lab.can_delete_video_candidate(actor, j.requested_by)
    AND (NOT public_view OR p.is_published)
  FOR UPDATE OF j;
  IF NOT FOUND THEN RETURN; END IF;

  SELECT coalesce(array_agg(script->>'id') FILTER (WHERE script_ids ? (script->>'id')), ARRAY[]::text[]),
         coalesce(jsonb_agg(script ORDER BY ord) FILTER (WHERE NOT script_ids ? (script->>'id')), '[]'::jsonb)
    INTO removed_ids, kept
  FROM jsonb_array_elements(coalesce(batch.result->'scripts','[]'::jsonb))
       WITH ORDINALITY AS rows(script,ord);

  IF cardinality(removed_ids) > 0 THEN
    DELETE FROM script_lab.script_reviews r
    WHERE r.project_slug=batch.project_slug
      AND r.batch_id IN (target_batch::text, 'example:' || target_batch::text)
      AND r.script_id=ANY(removed_ids);
    IF jsonb_array_length(kept) = 0 THEN
      DELETE FROM script_lab.video_jobs j
      WHERE j.project_slug=batch.project_slug AND j.mode='storyboard'
        AND j.status IN ('completed','failed','cancelled') AND j.payload->>'source_batch_id'=target_batch::text;
      DELETE FROM script_lab.script_jobs g WHERE g.id=batch.id AND g.kind='script' AND g.status<>'pending';
      DELETE FROM script_lab.video_jobs j WHERE j.id=batch.id;
    ELSE
      updated_result := jsonb_set(batch.result, '{scripts}', kept) || jsonb_build_object('storyboards',
        (SELECT coalesce(jsonb_agg(board ORDER BY ord), '[]'::jsonb)
         FROM jsonb_array_elements(coalesce(batch.result->'storyboards','[]'::jsonb))
              WITH ORDINALITY AS rows(board,ord)
         WHERE NOT coalesce((board->>'script_id')=ANY(removed_ids),false)));
      UPDATE script_lab.video_jobs j SET result=updated_result WHERE j.id=batch.id;
      UPDATE script_lab.script_jobs g SET result=updated_result, updated_at=now()
      WHERE g.id=batch.id AND g.kind='script' AND g.status='done';
      UPDATE script_lab.video_jobs j SET result=jsonb_set(j.result, '{storyboards}',
        (SELECT coalesce(jsonb_agg(board ORDER BY ord), '[]'::jsonb)
         FROM jsonb_array_elements(coalesce(j.result->'storyboards','[]'::jsonb))
              WITH ORDINALITY AS rows(board,ord)
         WHERE NOT coalesce((board->>'script_id')=ANY(removed_ids),false)))
      WHERE j.project_slug=batch.project_slug AND j.mode='storyboard'
        AND j.status='completed' AND j.payload->>'source_batch_id'=target_batch::text;
    END IF;
  END IF;
  RETURN QUERY SELECT to_jsonb(removed_ids), jsonb_array_length(kept), kept->0->>'id';
END $$;
REVOKE ALL ON FUNCTION script_lab.delete_video_candidates(uuid,jsonb,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION script_lab.delete_video_candidates(uuid,jsonb,text,boolean) TO ubuntu;
COMMIT;
