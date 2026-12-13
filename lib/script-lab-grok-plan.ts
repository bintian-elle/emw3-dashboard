import "server-only";
import { randomUUID } from "node:crypto";
import { resolveWebhook } from "./script-lab-grok-store";
import { listScriptLabLibrary } from "./script-lab-rule-store";
import { ruleCanBeSelected } from "./script-lab-rules";
import { maxPlannedScripts, type VideoChatMessage, type VideoPlan } from "./script-lab-video-plan";
import type { ScriptLabVisibility } from "./script-lab-store";
import { SCRIPT_LAB_COMPANY_ORIGIN, SCRIPT_LAB_PUBLIC_HOST } from "./script-lab-host";

type Result = { reply: string; enableRuleIds: string[]; disableRuleIds: string[]; count?: number };
type Task = { params: unknown; complete: (result: Result) => void; fail: () => void; allowed: Set<string> };
const runtime = globalThis as typeof globalThis & { scriptLabGrokPlanTasks?: Map<string, Task> };
const tasks = runtime.scriptLabGrokPlanTasks ??= new Map<string, Task>();

export function grokPlanPayload(id: string) {
  return tasks.get(id)?.params;
}

export function finishGrokPlan(id: string, body: Record<string, unknown>) {
  const task = tasks.get(id);
  if (!task) return "missing";
  if (body.status === "failed") { task.fail(); return "accepted"; }
  const result = body.recommendation as Partial<Result> | undefined;
  const validIds = (ids: unknown): ids is string[] => Array.isArray(ids) &&
    ids.every(id => typeof id === "string" && task.allowed.has(id)) && new Set(ids).size === ids.length;
  if (!result || typeof result.reply !== "string" || !result.reply.trim() || result.reply.length > 3500 ||
      !validIds(result.enableRuleIds) || !validIds(result.disableRuleIds) ||
      result.enableRuleIds.some(id => result.disableRuleIds!.includes(id)) ||
      (result.count !== undefined && (!Number.isInteger(result.count) || result.count < 1 || result.count > maxPlannedScripts))) return "invalid";
  task.complete(result as Result);
  return "accepted";
}

export async function suggestGrokPlan(input: VideoPlan & { messages: VideoChatMessage[] }, signal: AbortSignal, visibility: ScriptLabVisibility) {
  const origin = process.env.NODE_ENV === "development"
    ? process.env.SCRIPT_LAB_GROK_PLAN_ORIGIN?.trim()
    : visibility === "public" ? `https://${SCRIPT_LAB_PUBLIC_HOST}` : SCRIPT_LAB_COMPANY_ORIGIN;
  const key = process.env.GROK_BOT_WEBHOOK_KEY?.trim();
  if (!origin || !key || !process.env.SCRIPT_LAB_CALLBACK_SECRET?.trim()) {
    throw new Error("grok_plan_not_configured");
  }
  const callbackUrl = new URL("/api/script-lab/callback?mode=rule-recommendation", origin);
  const webhook = resolveWebhook(input.personaId);
  const { rules, dimensions } = await listScriptLabLibrary(visibility);
  const constraints = new Set(dimensions.filter(row => row.layer === "constraints").map(row => row.code));
  const catalog = rules.filter(row => !constraints.has(row.dimension) && ruleCanBeSelected(row))
    .map(({ id, dimension, code, label, label_en, notes }) => ({ id, dimension, code, label, label_en, notes }));
  const jobId = randomUUID();
  const payloadUrl = new URL(`/api/script-lab/jobs/${jobId}/payload?mode=rule-recommendation`, origin);
  signal.throwIfAborted();
  const result = Promise.withResolvers<Result>();
  const abort = () => result.reject(signal.reason);
  const params = {
    kind: "rule_recommendation",
    instructions: "Suggest rule selections for the user's latest request. Do not generate scripts, storyboards or creative directions. Use only catalog IDs. Respond in the user's language, explain briefly, and only return changes. If no change is needed, use empty arrays. Only include count if the user requests a different script count. POST {jobId,status:'done',recommendation:{reply,enableRuleIds,disableRuleIds,count?}} to callbackUrl with X-Callback-Secret.",
    draft: input.directions.map(({ count, ruleIds }) => ({ count, ruleIds })),
    selectedRuleIds: input.ruleIds,
    messages: input.messages,
    catalog,
  };
  tasks.set(jobId, { params, complete: result.resolve, fail: () => result.reject(new Error("grok_plan_failed")), allowed: new Set(catalog.map(rule => rule.id)) });
  signal.addEventListener("abort", abort, { once: true });
  try {
    const dispatch = fetch(webhook, {
      method: "POST", redirect: "error", signal,
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jobId, callbackUrl: callbackUrl.href, payloadUrl: payloadUrl.href }),
    }).then(response => {
      void response.body?.cancel().catch(() => undefined);
      if (!response.ok) throw new Error("grok_plan_failed");
    });
    const [, recommendation] = await Promise.all([dispatch, result.promise]);
    return { kind: "recommendation" as const, ...recommendation };
  } finally {
    signal.removeEventListener("abort", abort);
    tasks.delete(jobId);
  }
}
