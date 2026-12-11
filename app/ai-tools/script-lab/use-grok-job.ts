"use client";

import { useEffect, useState } from "react";
import type { LocalizedText } from "@/lib/script-lab-project";
import type { ScriptJobStatus } from "@/lib/script-lab-provider";

const pollInterval = 5000;
export const grokWaitLimit = 5 * 60_000;
export const grokGenerating = ["Generating (about 1–2 minutes)", "生成中（约 1–2 分钟）"] as const;

export function grokErrorMessage(error: unknown, t: (pair: LocalizedText) => string) {
  const code = error instanceof Error ? error.message : String(error);
  switch (code) {
    case "grok_not_configured": return t(["Grok Bot is not configured.", "Grok Bot 尚未配置。"]);
    case "persona_webhook_not_configured": return t(["The selected persona has no Grok Bot webhook configured.", "所选人设尚未绑定 Grok Bot Webhook。"]);
    case "persona_unavailable": return t(["The selected persona is unavailable. Choose another persona and retry.", "所选人设已不可用，请重新选择。"]);
    case "grok_dispatch_failed": return t(["Grok Bot did not accept the request. Try again.", "Grok Bot 未接收请求，请重试。"]);
    case "grok_timeout": return t(["No result after 5 minutes. You can try again.", "5 分钟内未收到结果，可以重试。"]);
    case "grok_failed": return t(["Grok Bot reported a generation error. Try again.", "Grok Bot 报告生成失败，请重试。"]);
    default: return null;
  }
}

export async function waitForGrokJob(jobId: string, signal: AbortSignal, customer = false): Promise<ScriptJobStatus> {
  const deadline = Date.now() + grokWaitLimit;
  for (;;) {
    signal.throwIfAborted();
    let next = deadline;
    try {
      const response = await fetch(`${customer ? "/script-lab" : "/api/script-lab"}/jobs/${jobId}`, {
        cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, Math.min(10000, deadline - Date.now()))) ]),
      });
      if (response.status === 401 || response.status === 404) throw new Error("job_unavailable");
      if (response.ok) {
        const job = await response.json() as ScriptJobStatus;
        if (job.status !== "pending") return job;
        next = Math.min(deadline, Date.parse(job.createdAt) + grokWaitLimit);
      }
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof Error && error.message === "job_unavailable") throw error;
    }
    const delay = Math.min(pollInterval, next - Date.now());
    if (delay <= 0) throw new Error("grok_timeout");
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, delay);
      function abort() { clearTimeout(timeout); reject(signal.reason); }
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) abort();
    });
  }
}

export function useGrokJob(jobId: string | null, customer = false) {
  const [outcome, setOutcome] = useState<{ id: string; job?: ScriptJobStatus; issue?: string }>();
  useEffect(() => {
    if (!jobId) return;
    const controller = new AbortController();
    void waitForGrokJob(jobId, controller.signal, customer).then(job => {
      if (!controller.signal.aborted) setOutcome({ id: jobId, job });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setOutcome({ id: jobId, issue: error instanceof Error ? error.message : "unavailable" });
    });
    return () => controller.abort();
  }, [jobId, customer]);
  return outcome?.id === jobId ? outcome : undefined;
}
