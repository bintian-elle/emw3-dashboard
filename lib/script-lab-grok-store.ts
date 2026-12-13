import "server-only";
import { expectedScriptLanguage } from "./script-lab-grok-result";
import { SCRIPT_LAB_PUBLIC_HOST } from "./script-lab-host";
import type { ScriptJobKind, ScriptJobStatus } from "./script-lab-provider";
import { queryScriptLabFor, type ScriptLabVisibility } from "./script-lab-store";

type Actor = { email: string; name: string };
type Params = Record<string, unknown>;
const publicOrigin = `https://${SCRIPT_LAB_PUBLIC_HOST}`;
export const scriptGrokCallbackUrl = `${publicOrigin}/api/script-lab/callback`;

export async function finishGrokJob(jobId: string, error: string | null, result: unknown, stopActor?: string, visibility: ScriptLabVisibility = "internal") {
  // JSON envelopes keep nullable arguments portable across the local SQL tunnel.
  const [row] = await queryScriptLabFor<{ updated: boolean }>(visibility,
    `SELECT script_lab.finish_grok_job($1::uuid, nullif($2,''), nullif($3,'null')::jsonb, nullif($4,'')) AS updated`,
    [jobId, error ?? "", JSON.stringify(result ?? null), stopActor ?? ""],
  );
  return row?.updated ?? false;
}

export async function getGrokTask(jobId: string, visibility: ScriptLabVisibility = "internal") {
  const [row] = await queryScriptLabFor<{ kind: ScriptJobKind; status: ScriptJobStatus["status"]; params: Params }>(visibility,
    `SELECT kind, status, params - 'images' AS params FROM script_lab.script_jobs WHERE id=$1::uuid`, [jobId]);
  return row;
}

export async function getGrokJob(jobId: string, email: string, visibility: ScriptLabVisibility = "internal") {
  const [row] = await queryScriptLabFor<ScriptJobStatus>(visibility,
    `SELECT id AS "jobId", status, result, error, created_at AS "createdAt", updated_at AS "updatedAt"
     FROM script_lab.script_jobs WHERE id=$1::uuid AND lower(requested_by)=lower($2)`, [jobId, email]);
  return row;
}

export function resolveWebhook(personaId: string | undefined) {
  const configured = process.env.GROK_BOT_WEBHOOK_URLS?.trim();
  let urls: Record<string, unknown> = {};
  if (configured) {
    try {
      const parsed: unknown = JSON.parse(configured);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
      urls = parsed as Record<string, unknown>;
    } catch { throw new Error("grok_not_configured"); }
  }
  const name = personaId ?? "default";
  const address = Object.hasOwn(urls, name) ? urls[name] : undefined;
  const webhook = typeof address === "string" && address.trim() ? address.trim()
    : personaId ? undefined : typeof urls["ellie-brooks"] === "string" ? urls["ellie-brooks"].trim() : process.env.GROK_BOT_WEBHOOK_URL?.trim();
  if (!webhook) throw new Error(personaId ? "persona_webhook_not_configured" : "grok_not_configured");
  let url: URL;
  try { url = new URL(webhook); } catch { throw new Error("grok_not_configured"); }
  const local = process.env.NODE_ENV === "development" && url.protocol === "http:" && url.hostname === "127.0.0.1";
  if ((!local && url.protocol !== "https:") || url.username || url.password) throw new Error("grok_not_configured");
  return url;
}

export async function submitGrokScriptJob(data: Params, actor: Actor, jobId: string, visibility: ScriptLabVisibility = "internal") {
  const persona = data.persona as { id?: string } | undefined;
  const url = resolveWebhook(persona?.id);
  const key = process.env.GROK_BOT_WEBHOOK_KEY?.trim();
  if (!key || !process.env.SCRIPT_LAB_CALLBACK_SECRET?.trim()) throw new Error("grok_not_configured");

  const { items, rules, excellent_examples, trend_references, ...brief } = data;
  const outputItems = (items as { item_id: string; fixed_elements?: { dimension_code: string; value_code: string }[] }[]).map(item => ({
    ...item,
    output_language: expectedScriptLanguage(item.fixed_elements ?? []),
  }));
  const params = {
    kind: "script", callback_contract: "script-lab-grok-v1",
    require_trend_attribution: Array.isArray(trend_references) && trend_references.length > 0,
    output_instructions: [
      "Write every generated text field only in the item's output_language (or the confirmed market language). Use plain strings and omit translations.",
      "POST {jobId,status:'done',scripts:[...]} to callbackUrl. Match the count and copy each item_id exactly.",
      "Read params.trend_references before drafting. Each script returns trend_references_used: [{title,url,reason}] with the exact title and URL of each trend actually used and a brief reason explaining what informed the script. Return [] if none were used.",
      "Script fields: item_id, language, title, copy:{hook,body,cta}, rationale:{context,proof,check}, storyboard:{scenes:[{startSeconds,endSeconds,visual,voiceover,subtitle,visualPrompt,purpose}]}, compliance:{checks:[{check_id,rule_id,status,field_path,shot_no,note,evidence_refs}]}.",
      "Storyboard seconds are integers, contiguous from zero through the selected length or 30 seconds. Checks require unique IDs, status passed/failed/needs_verification/not_applicable, nullable rule_id/field_path/shot_no, one-based shot numbers, and an evidence_refs array.",
    ].join(" "),
    items: outputItems, ...brief, rules, excellent_examples, trend_references,
  };
  const [row] = await queryScriptLabFor<{ created: boolean }>(visibility,
    `SELECT script_lab.start_grok_job($1::uuid,$2,$3,$4,$5::jsonb) AS created`,
    [jobId, params.kind, actor.email, actor.name, JSON.stringify(params)],
  );
  if (!row?.created) {
    const existing = await getGrokJob(jobId, actor.email, visibility);
    if (!existing || existing.status === "failed") throw new Error("grok_dispatch_failed");
    return { jobId, status: "pending" as const };
  }

  const payloadUrl = `${publicOrigin}/api/script-lab/jobs/${jobId}/payload`;
  try {
    const response = await fetch(url, {
      method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(12_000),
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ jobId, callbackUrl: scriptGrokCallbackUrl, payloadUrl }),
    });
    void response.body?.cancel().catch(() => undefined);
    if (!response.ok) throw new Error("grok_dispatch_failed");
  } catch {
    const failed = await finishGrokJob(jobId, "grok_dispatch_failed", null, undefined, visibility);
    if (failed) throw new Error("grok_dispatch_failed");
  }
  return { jobId, status: "pending" as const };
}

export function isGrokDispatchError(error: unknown): error is Error {
  return error instanceof Error && ["grok_not_configured", "grok_dispatch_failed", "persona_webhook_not_configured"].includes(error.message);
}
