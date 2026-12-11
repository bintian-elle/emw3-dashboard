import "server-only";

import { SCRIPT_LAB_PUBLIC_HOST } from "./script-lab-host";
import type { ScriptJobKind, ScriptJobStatus } from "./script-lab-provider";
import { queryScriptLabFor, type ScriptLabVisibility } from "./script-lab-store";

type Actor = { email: string; name: string };
type Params = Record<string, unknown>;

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

function resolveWebhook(personaId: string | undefined) {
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
    : personaId ? undefined : process.env.GROK_BOT_WEBHOOK_URL?.trim();
  if (!webhook) throw new Error(personaId ? "persona_webhook_not_configured" : "grok_not_configured");
  let url: URL;
  try { url = new URL(webhook); } catch { throw new Error("grok_not_configured"); }
  const local = process.env.NODE_ENV === "development" && url.protocol === "http:" && url.hostname === "127.0.0.1";
  if ((!local && url.protocol !== "https:") || url.username || url.password) throw new Error("grok_not_configured");
  return url;
}

export function hasGrokConfiguration() {
  return Boolean(process.env.GROK_BOT_WEBHOOK_KEY?.trim() && process.env.SCRIPT_LAB_CALLBACK_SECRET?.trim() &&
    (process.env.GROK_BOT_WEBHOOK_URLS?.trim() || process.env.GROK_BOT_WEBHOOK_URL?.trim()));
}

export async function submitGrokScriptJob(data: Params, actor: Actor, jobId: string, visibility: ScriptLabVisibility = "internal") {
  const persona = data.persona as { id?: string } | undefined;
  const url = resolveWebhook(persona?.id);
  const key = process.env.GROK_BOT_WEBHOOK_KEY?.trim();
  if (!key || !process.env.SCRIPT_LAB_CALLBACK_SECRET?.trim()) throw new Error("grok_not_configured");

  const params = { ...data, kind: "script", callback_contract: "script-lab-grok-v1" };
  const [row] = await queryScriptLabFor<{ created: boolean }>(visibility,
    `SELECT script_lab.start_grok_job($1::uuid,$2,$3,$4,$5::jsonb) AS created`,
    [jobId, params.kind, actor.email, actor.name, JSON.stringify(params)],
  );
  if (!row?.created) {
    const existing = await getGrokJob(jobId, actor.email, visibility);
    if (!existing || existing.status === "failed") throw new Error("grok_dispatch_failed");
    return { jobId, status: "pending" as const };
  }

  const callbackUrl = `https://${SCRIPT_LAB_PUBLIC_HOST}/api/script-lab/callback${visibility === "public" ? "?workspace=customer" : ""}`;
  try {
    const response = await fetch(url, {
      method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(12_000),
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ jobId, callbackUrl, params }),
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
