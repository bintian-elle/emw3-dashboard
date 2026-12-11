import "server-only";

import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { parseTextExample } from "./script-lab-manual-example";
import { queryScriptLabFor, type ScriptLabVisibility } from "./script-lab-store";

type Candidate = { id: string; batch_id: string; script_id: string; title: [string, string]; content: unknown };

export async function recommendExamples(message: string, signal: AbortSignal, visibility: ScriptLabVisibility) {
  const candidates = await queryScriptLabFor<Candidate>(visibility, `
    SELECT j.batch_id::text || ':' || (s->>'id') AS id, j.batch_id::text AS batch_id,
           s->>'id' AS script_id, s->'pain' AS title,
           jsonb_build_object('copy',left((s->'copy')::text,1300),'combination',s->'combination') AS content
    FROM script_lab.video_jobs j
    CROSS JOIN LATERAL jsonb_array_elements(coalesce(j.result->'scripts','[]'::jsonb)) s
    WHERE j.project_slug='biceek' AND j.mode='script' AND j.status='completed'
      AND s ? 'id' AND s ? 'pain' AND NOT EXISTS (
        SELECT 1 FROM LATERAL (
          SELECT decision FROM script_lab.script_reviews e
          WHERE e.project_slug='biceek' AND e.batch_id='example:' || j.batch_id::text AND e.script_id=s->>'id'
          ORDER BY e.reviewed_at DESC, e.id DESC LIMIT 1
        ) latest WHERE decision='approved'
      )
    ORDER BY j.finished_at DESC, j.id DESC, s->>'id' LIMIT 60
  `);
  const raw = await new Promise<string>((accept, reject) => {
    const worker = spawn("python3", [resolve("scripts/script-lab/ai-video.py"), "--recommend-examples"], {
      signal, timeout: 100_000, stdio: ["pipe", "pipe", "ignore"],
    });
    let output = "";
    worker.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      output += chunk;
      if (output.length > 32_000) worker.kill();
    });
    worker.on("error", reject);
    worker.stdin.on("error", reject);
    worker.on("close", code => code === 0 ? accept(output) : reject(new Error("recommendations_unavailable")));
    worker.stdin.end(JSON.stringify({ request: message, candidates }));
  });
  const result = JSON.parse(raw) as { recommendations?: { id?: unknown; reason?: unknown }[]; draft?: unknown };
  if (!Array.isArray(result.recommendations)) throw new Error("recommendations_unavailable");
  const draft = parseTextExample(result.draft);
  if (result.draft != null && !draft) throw new Error("invalid_text_example");
  if (draft) return { draft, recommendations: [] };
  const available = new Map(candidates.map(candidate => [candidate.id, candidate]));
  const recommendations = result.recommendations.slice(0, 6).flatMap(({ id, reason }) => {
    const candidate = typeof id === "string" ? available.get(id) : undefined;
    if (!candidate || typeof reason !== "string" || !reason.trim() || reason.length > 1000) return [];
    available.delete(candidate.id);
    const { batch_id, script_id, title } = candidate;
    return [{ id: candidate.id, batch_id, script_id, title, reason }];
  });
  return { draft: null, recommendations };
}

export async function confirmRecommendedExamples(ids: { batch_id: string; script_id: string }[], actor: { scope: string; email: string }, visibility: ScriptLabVisibility) {
  return queryScriptLabFor(visibility, `
    INSERT INTO script_lab.script_reviews (project_slug,batch_id,script_id,script_revision,decision,note,actor_scope,actor_email)
    SELECT 'biceek', 'example:' || c.batch_id, c.script_id, c.revision, 'approved', c.title, $2, $3
    FROM (
      SELECT x.batch_id,x.script_id,s->>'revision' AS revision,(s->'pain')::text AS title,count(*) OVER () AS total
      FROM jsonb_to_recordset($1::jsonb) x(batch_id text,script_id text)
      JOIN script_lab.video_jobs j ON j.batch_id::text=x.batch_id AND j.project_slug='biceek' AND j.mode='script' AND j.status='completed'
      CROSS JOIN LATERAL jsonb_array_elements(coalesce(j.result->'scripts','[]'::jsonb)) s
      WHERE s->>'id'=x.script_id
    ) c
    WHERE c.total=$4::integer
    RETURNING script_id
  `, [JSON.stringify(ids), actor.scope, actor.email, String(ids.length)]);
}
