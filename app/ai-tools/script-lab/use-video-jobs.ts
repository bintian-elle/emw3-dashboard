"use client";

import { useEffect, useState } from "react";
import { useGeneratorStorage, writeGeneratorStorage } from "./use-generator-selection";
import type { VideoBatch, VideoHistoryEntry, VideoJob } from "@/lib/script-lab-video-jobs";

export function videoEndpoint(customer: boolean) {
  return customer ? "/script-lab/prepare" : "/ai-tools/script-lab/prepare";
}

export function useVideoJobs(customer: boolean, active = true, controlScope?: string, trackedJobId?: string, background = false) {
  const endpoint = videoEndpoint(customer);
  const sharedKey = `script-lab:video-jobs:${customer ? "v1" : "v2"}:${endpoint}`;
  const key = controlScope ? `${sharedKey}:controls:${controlScope}` : sharedKey;
  const shared = useGeneratorStorage(sharedKey);
  const snapshot = useGeneratorStorage(key);
  const jobs = parseStored<VideoJob[]>(snapshot ?? shared) ?? [];
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      let busy = Boolean(trackedJobId);
      try {
        const response = await fetch(controlScope ? `${endpoint}?controls=1` : endpoint, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error("jobs_unavailable");
        const result = await response.json() as { jobs: VideoJob[] };
        if (!controller.signal.aborted && Array.isArray(result.jobs)) {
          busy = result.jobs.some(job => job.status === "queued" || job.status === "running");
          writeGeneratorStorage(key, JSON.stringify(result.jobs));
        }
      } catch {
        // Keep the last successful snapshot during reconnects.
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, background && !busy ? 15000 : customer ? 2500 : 5000);
    }
    if (background && !trackedJobId) timer = setTimeout(poll, 200);
    else void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [endpoint, active, key, controlScope, customer, trackedJobId, background]);
  return jobs;
}

export function useVideoHistory(customer: boolean, scope: string | undefined, open: boolean) {
  const endpoint = videoEndpoint(customer);
  const key = `script-lab:video-history:v1:${endpoint}:${scope ?? ""}`;
  const entries = parseStored<VideoHistoryEntry[]>(useGeneratorStorage(key));
  const [failedKey, setFailedKey] = useState<string>();
  useEffect(() => {
    if (!scope || !open) return;
    const controller = new AbortController();
    void fetch(`${endpoint}?history=1`, { signal: controller.signal, cache: "no-store" })
      .then(async response => {
        if (!response.ok) throw new Error();
        const { history } = await response.json() as { history: VideoHistoryEntry[] };
        if (!Array.isArray(history)) throw new Error();
        if (!controller.signal.aborted) {
          writeGeneratorStorage(key, JSON.stringify(history));
          setFailedKey(undefined);
        }
      })
      .catch(() => { if (!controller.signal.aborted) setFailedKey(key); });
    return () => controller.abort();
  }, [endpoint, key, open, scope]);
  return { entries: scope ? entries : undefined, failed: failedKey === key };
}

export function parseStored<T>(raw: string | null): T | undefined {
  try { return raw ? JSON.parse(raw) as T : undefined; } catch { return undefined; }
}

export function useVideoBatch(customer: boolean, batchId: string | null) {
  const endpoint = videoEndpoint(customer);
  const key = `script-lab:video-batch:${customer ? "v1" : "v2"}:${endpoint}:${batchId ?? ""}`;
  const loaded = parseStored<VideoBatch>(useGeneratorStorage(key));
  const [failedId, setFailedId] = useState<string>();
  useEffect(() => {
    if (!batchId) return;
    const controller = new AbortController();
    void fetch(`${endpoint}?batch=${batchId}`, { signal: controller.signal, cache: "no-store" })
      .then(async response => {
        if (response.status === 404 && !controller.signal.aborted) {
          writeGeneratorStorage(key, "");
          setFailedId(batchId);
          return;
        }
        if (!response.ok) throw new Error("batch_unavailable");
        const result = await response.json() as VideoBatch;
        if (!controller.signal.aborted && result.batch_id === batchId) {
          writeGeneratorStorage(key, JSON.stringify(result));
          setFailedId(undefined);
        }
      }).catch(() => { if (!controller.signal.aborted) setFailedId(batchId); });
    return () => controller.abort();
  }, [endpoint, batchId, key]);
  const batch = loaded?.batch_id === batchId ? loaded : undefined;
  return { batch, failed: !batch && failedId === batchId };
}
