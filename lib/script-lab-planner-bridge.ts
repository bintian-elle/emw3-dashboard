import "server-only";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { BridgeAttachment } from "./codex-bridge";
import { codexBridgeConfiguration } from "./codex-bridge-config";

type PlannerJob = {
  job_id: string;
  status: "queued" | "running" | "completed" | "failed" | "cancelled";
  result?: { answer_markdown?: string };
  error?: { code?: string };
};
type Timing = { stage: PlannerJob["status"]; elapsedMs: number };

export async function invokeBridgeVideoPlanner(context: { messages: { text: string }[] }, signal: AbortSignal, onTiming?: (timing: Timing) => void) {
  const plannerDirectory = process.env.SCRIPT_LAB_PLANNER_ENTRY
    ? dirname(process.env.SCRIPT_LAB_PLANNER_ENTRY)
    : resolve("scripts/script-lab");
  const prompt = await readFile(resolve(plannerDirectory, "agents/ai-video-planning.md"), "utf8");
  const day = new Date().toISOString().slice(0, 10);
  const answer = await askScopedBridge({
    dashboard: "script-lab-video-plan",
    language: /\p{Script=Han}/u.test(context.messages.at(-1)?.text ?? "") ? "zh" : "en",
    period: { start: day, end: day }, label: "Script Lab",
    question: `${prompt}\n\nPut the JSON object in the Bridge's answer_markdown field. The value of kind must be exactly "plan" or "question". Include reply, ruleIds, and directions. Each entry in directions contains only count and ruleIds. If all scripts share the same variables, use one entry.`,
    context: { script_lab_planning_context: context },
  }, signal, onTiming);
  const block = answer.match(/\x60\x60\x60(?:json)?\s*([\s\S]*?)\x60\x60\x60/i);
  try {
    const result = JSON.parse(block?.[1] ?? answer);
    if (result?.kind === "script_lab_plan") result.kind = "plan";
    return result;
  } catch { throw new Error("invalid_ai_plan"); }
}

type Period = { start: string; end: string };
export async function askScopedBridge(input: {
  dashboard: string; language: "zh" | "en"; label: string; period: Period; comparison?: Period;
  question: string; context: Record<string, unknown>; attachments?: BridgeAttachment[];
}, signal: AbortSignal, onTiming?: (timing: Timing) => void) {
  const { baseUrl, apiKey } = codexBridgeConfiguration();
  const headers = { authorization: `Bearer ${apiKey}`, "content-type": "application/json" };
  const endpoint = `${baseUrl}/v1/codex/jobs`;
  const started = performance.now();
  let job: PlannerJob | undefined;
  let lastStatus: PlannerJob["status"] | undefined;
  try {
    signal.throwIfAborted();
    // Keep the enqueue response even if the editor stops while the job ID is in flight.
    const submitted = await fetch(endpoint, {
      method: "POST", headers, cache: "no-store",
      body: JSON.stringify({
        request_id: `${input.dashboard}:${randomUUID()}`,
        dashboard_id: input.dashboard, mode: "question", language: input.language,
        period: input.period, comparison: input.comparison ?? null, preset_label: input.label,
        comparison_label: input.comparison ? "Comparison period" : "None",
        question: input.question, analysis_payload: input.context, attachments: input.attachments ?? [],
      }),
    });
    if (!submitted.ok) throw new Error("planner_unavailable");
    const accepted = await submitted.json() as PlannerJob;
    if (!/^[a-f0-9]{32}$/i.test(accepted.job_id)) throw new Error("planner_unavailable");
    job = accepted;
    signal.throwIfAborted();
    for (;;) {
      if (job.status !== lastStatus) onTiming?.({ stage: job.status, elapsedMs: Math.round(performance.now() - started) });
      lastStatus = job.status;
      if (job.status !== "queued" && job.status !== "running") break;
      await delay(1000, undefined, { signal });
      const response = await fetch(`${endpoint}/${job.job_id}`, { headers, signal, cache: "no-store" });
      if (!response.ok) throw new Error("planner_unavailable");
      const next = await response.json() as PlannerJob;
      if (next.job_id !== job.job_id) throw new Error("planner_unavailable");
      job = next;
    }
    if (job.error?.code === "execution_timeout") throw new Error("planner_timeout");
    if (job.status !== "completed") throw new Error("planner_unavailable");
    const answer = job.result?.answer_markdown?.trim();
    if (!answer) throw new Error("planner_unavailable");
    return answer;
  } catch (error) {
    if (job && (job.status === "queued" || job.status === "running")) {
      await fetch(`${endpoint}/${job.job_id}/cancel`, { method: "POST", headers, signal: AbortSignal.timeout(3000) })
        .then(response => response.body?.cancel()).catch(() => undefined);
    }
    throw error;
  }
}
