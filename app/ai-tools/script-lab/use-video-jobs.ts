"use client";

import { useEffect, useState } from "react";
import { readGeneratorStorage, useGeneratorStorage, writeGeneratorStorage } from "./use-generator-selection";
import type { CandidateDeletion, VideoBatch, VideoHistoryEntry, VideoJob } from "@/lib/script-lab-video-jobs";

export function videoEndpoint(customer: boolean) {
  return customer ? "/script-lab/prepare" : "/ai-tools/script-lab/prepare";
}

const videoJobsKey = (customer: boolean) => `script-lab:video-jobs:${customer ? "v1" : "v2"}:${videoEndpoint(customer)}`;
const videoBatchKey = (customer: boolean, batchId: string | null) =>
  `script-lab:video-batch:${customer ? "v1" : "v2"}:${videoEndpoint(customer)}:${batchId ?? ""}`;

export function updateCandidateCache(customer: boolean, batchId: string, scope: string, deletion: CandidateDeletion, ids: string[]) {
  const shared = videoJobsKey(customer);
  for (const key of [shared, `${shared}:controls:${scope}`]) {
    const jobs = parseStored<VideoJob[]>(readGeneratorStorage(key));
    if (jobs) writeGeneratorStorage(key, JSON.stringify(jobs.flatMap(job => job.batch_id !== batchId ? [job]
      : deletion.remaining ? [{ ...job, generated_count: deletion.remaining, first_script_id: deletion.first_script_id }] : [])));
  }
  const base = videoBatchKey(customer, batchId);
  const removed = new Set(ids);
  for (const key of [base, `${base}:controls:${scope}`]) {
    const saved = parseStored<VideoBatch>(readGeneratorStorage(key));
    if (!deletion.remaining) writeGeneratorStorage(key, "");
    else if (saved) writeGeneratorStorage(key, JSON.stringify({
      ...saved, generated_count: deletion.remaining, first_script_id: deletion.first_script_id,
      scripts: saved.scripts.filter(script => !removed.has(script.id)),
      storyboards: saved.storyboards?.filter(board => !removed.has(board.script_id)),
    }));
  }
  const historyKey = `script-lab:video-history:v1:${videoEndpoint(customer)}:${scope}`;
  const history = parseStored<VideoHistoryEntry[]>(readGeneratorStorage(historyKey));
  if (history) writeGeneratorStorage(historyKey, JSON.stringify(history.flatMap(entry => entry.batch_id !== batchId ? [entry]
    : deletion.remaining ? [{ ...entry, generated_count: deletion.remaining, first_script_id: deletion.first_script_id }] : [])));
}

export function useVideoJobs(customer: boolean, active = true, controlScope?: string, trackedJobId?: string, background = false) {
  const endpoint = videoEndpoint(customer);
  const sharedKey = videoJobsKey(customer);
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

export function useVideoBatch(customer: boolean, batchId: string | null, scope?: string) {
  const endpoint = videoEndpoint(customer);
  const sharedKey = videoBatchKey(customer, batchId);
  const key = scope ? `${sharedKey}:controls:${scope}` : sharedKey;
  const shared = useGeneratorStorage(sharedKey);
  const loaded = parseStored<VideoBatch>(useGeneratorStorage(key) ?? shared);
  const [failedId, setFailedId] = useState<string>();
  useEffect(() => {
    if (!batchId) return;
    const controller = new AbortController();
    void fetch(`${endpoint}?batch=${batchId}${scope ? "&controls=1" : ""}`, { signal: controller.signal, cache: "no-store" })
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
  }, [endpoint, batchId, key, scope]);
  const batch = loaded?.batch_id === batchId ? loaded : undefined;
  return { batch, failed: !batch && failedId === batchId };
}
