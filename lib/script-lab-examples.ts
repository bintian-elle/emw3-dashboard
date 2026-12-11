import "server-only";

import { manualExampleBatch, type ManualExample } from "./script-lab-manual-example";
import { sampleScriptBatch, sampleStoryboards } from "./script-lab-sample-batch";
import { googleVideoExampleBatch, parseVideoExampleLink, tiktokShortLink, type VideoExample, type VideoExampleSource } from "./script-lab-video-example";
import { queryScriptLabFor } from "./script-lab-store";
import { scriptStoryboardEntries } from "./script-lab-video-job-store";

export function listExamples(visibility: "public" | "internal", localTimeout?: number) {
  const details = "v.details || jsonb_build_object('analysisStatus', CASE WHEN v.analysis_status='grok_pending' THEN 'running' ELSE v.analysis_status END, 'analysisError', v.analysis_error)";
  return queryScriptLabFor<{ batch_id: string; script_id: string; title: [string, string]; saved_at: string; video: VideoExample | null; manual: ManualExample | null }>(visibility,
    `SELECT substr(e.batch_id,9) AS batch_id, e.script_id, coalesce(v.details->'title', e.note::jsonb->'title', e.note::jsonb) AS title, e.reviewed_at AS saved_at, ${details} AS video, e.note::jsonb->'manual' AS manual
     FROM (SELECT DISTINCT ON (batch_id,script_id) * FROM script_lab.script_reviews
           WHERE project_slug='biceek' AND batch_id LIKE 'example:%' ORDER BY batch_id,script_id,reviewed_at DESC,id DESC) e
     JOIN script_lab.projects p ON p.slug=e.project_slug
     LEFT JOIN script_lab.video_examples v ON v.project_slug=e.project_slug
       AND e.batch_id='example:' || $1 AND v.video_id=e.script_id
     WHERE e.decision='approved' ${visibility === "public" ? "AND p.is_published" : ""}
       AND (substr(e.batch_id,9) !~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
         OR EXISTS (SELECT 1 FROM script_lab.video_jobs j
           CROSS JOIN LATERAL jsonb_array_elements(coalesce(j.result->'scripts','[]'::jsonb)) script
           WHERE j.project_slug=e.project_slug AND j.batch_id::text=substr(e.batch_id,9)
             AND j.mode='script' AND j.status='completed' AND script->>'id'=e.script_id))
     ORDER BY e.reviewed_at DESC`,
    [googleVideoExampleBatch], localTimeout,
  );
}

export async function resolveVideoExampleLink(url: string) {
  const direct = parseVideoExampleLink(url);
  if (direct) return direct;
  let next = tiktokShortLink(url);
  for (let step = 0; next && step < 4; step++) {
    const head = await fetch(next, { redirect: "manual", signal: AbortSignal.timeout(4000), cache: "no-store" });
    const location = head.status >= 300 && head.status < 400 ? head.headers.get("location") : null;
    await head.body?.cancel();
    if (!location) break;
    const target = new URL(location, next).href;
    const source = parseVideoExampleLink(target);
    if (source?.platform === "tiktok") return source;
    next = tiktokShortLink(target);
  }
  return null;
}

export async function submitVideoExample(source: VideoExampleSource, email: string, visibility: "public" | "internal") {
  await queryScriptLabFor(visibility, "SELECT script_lab.submit_video_example($1, $2::jsonb, $3)", [source.key, JSON.stringify(source), email]);
  return (await listExamples(visibility)).find(example => example.batch_id === googleVideoExampleBatch && example.script_id === source.key);
}

export function saveExamples(batch: string, entries: object[], saved: boolean, actor: { scope: string; email: string }, visibility: "public" | "internal") {
  return queryScriptLabFor<{ script_id: string }>(visibility,
    `INSERT INTO script_lab.script_reviews (project_slug,batch_id,script_id,script_revision,decision,note,actor_scope,actor_email)
     SELECT p.slug,$1,e.script_id,e.script_revision,$3,e.note,$4,$5
     FROM script_lab.projects p CROSS JOIN jsonb_to_recordset($2::jsonb) e(script_id text,script_revision text,note text)
     WHERE p.slug='biceek' ${visibility === "public" ? "AND p.is_published" : ""} RETURNING script_id`,
    [batch, JSON.stringify(entries), saved ? "approved" : "rejected", actor.scope, actor.email],
  );
}

export function exampleReferenceKey(batch: string, script: string) {
  return `${batch}:${script}`;
}

export async function loadExampleReferences(visibility: "public" | "internal", keys?: Set<string>) {
  const examples = (await listExamples(visibility, keys ? 18000 : undefined)).filter(item => !keys || keys.has(exampleReferenceKey(item.batch_id, item.script_id)));
  if (!examples.length) return [];
  const stored = await queryScriptLabFor<{ batch_id: string; script_id: string; script: Record<string, unknown>; storyboard: Record<string, unknown> | null }>(visibility,
    `SELECT j.batch_id, e.script_id, script - 'compliance' AS script,
      (SELECT entry.board->'storyboard' FROM (${scriptStoryboardEntries}) entry
       WHERE entry.script_id=e.script_id AND entry.board->>'script_revision'=script->>'revision'
       ORDER BY entry.integrated DESC,entry.finished DESC,entry.board->>'id' LIMIT 1) AS storyboard
     FROM jsonb_to_recordset($1::jsonb) e(batch_id text,script_id text)
     JOIN script_lab.video_jobs j ON j.batch_id::text=e.batch_id AND j.project_slug='biceek' AND j.status='completed'
     CROSS JOIN LATERAL jsonb_array_elements(coalesce(j.result->'scripts','[]'::jsonb)) script
     WHERE script->>'id'=e.script_id`,
    [JSON.stringify(examples.map(({ batch_id, script_id }) => ({ batch_id, script_id })))], keys ? 18000 : undefined,
  );
  const references = [...stored, ...examples.flatMap(example => example.batch_id === manualExampleBatch && example.manual ? [{
    batch_id: example.batch_id, script_id: example.script_id,
    script: { title: example.title, copy: { hook: example.manual.hook, body: example.manual.body, cta: example.manual.cta }, notes: example.manual.notes },
    storyboard: example.manual.storyboard || null,
  }] : []), ...examples.flatMap(example => example.video?.analysis ? [{
    batch_id: example.batch_id, script_id: example.script_id, script: {
      title: example.title, ...example.video.analysis,
      combination: example.video.analysis.matchedVariables ?? example.video.analysis.combination,
    }, storyboard: example.video.analysis.storyboard,
  }] : []), ...examples.flatMap(example => {
    if (example.batch_id !== sampleScriptBatch.id) return [];
    const script = sampleScriptBatch.scripts.find(item => item.id === example.script_id);
    return script ? [{ batch_id: example.batch_id, script_id: example.script_id, script, storyboard: sampleStoryboards.get(script.id) ?? null }] : [];
  })];
  return keys ? references : references.map(({ batch_id, script, storyboard }) => ({ batch_id, script, storyboard }));
}
