import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { parseGrokResult } from "@/lib/script-lab-grok-result";
import { finishGrokJob, getGrokTask } from "@/lib/script-lab-grok-store";
import { videoIdPattern } from "@/lib/script-lab-video-jobs";

export const runtime = "nodejs";

const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const hash = (value: string) => createHash("sha256").update(value).digest();
const maxCallbackBytes = 20 * 1024 * 1024;

export async function POST(request: Request) {
  const expected = process.env.SCRIPT_LAB_CALLBACK_SECRET?.trim();
  const supplied = request.headers.get("x-callback-secret");
  if (!expected || !supplied || !timingSafeEqual(hash(expected), hash(supplied))) return reply({ error: "unauthorized" }, 401);
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return reply({ error: "invalid_request" }, 415);
  if (Number(request.headers.get("content-length")) > maxCallbackBytes) return reply({ error: "payload_too_large" }, 413);
  if (!request.body) return reply({ error: "invalid_request" }, 400);

  let body: Record<string, unknown>;
  const reader = request.body.getReader();
  try {
    const buffers: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxCallbackBytes) {
        void reader.cancel().catch(() => undefined);
        return reply({ error: "payload_too_large" }, 413);
      }
      buffers.push(value);
    }
    body = JSON.parse(Buffer.concat(buffers, size).toString("utf8"));
  } catch {
    return reply({ error: "invalid_request" }, 400);
  }

  if (!body || typeof body.jobId !== "string" || !videoIdPattern.test(body.jobId) || (body.status !== "done" && body.status !== "failed")) {
    return reply({ error: "invalid_request" }, 400);
  }

  try {
    const visibility = new URL(request.url).searchParams.get("workspace") === "customer" ? "public" : "internal";
    const task = await getGrokTask(body.jobId, visibility);
    if (!task) return reply({ error: "job_not_found" }, 404);
    if (task.status !== "pending") return reply({ accepted: true });
    if (body.status === "failed") {
      const error = typeof body.error === "string" ? body.error.replace(/[\u0000]/g, "").trim().slice(0, 1000) : "";
      await finishGrokJob(body.jobId, error || "grok_failed", null, undefined, visibility);
      return reply({ accepted: true });
    }
    if (task.kind !== "script") return reply({ error: "unsupported_task" }, 422);
    const result = parseGrokResult(task.params, body);
    if ("invalid" in result) {
      const { invalid, ...details } = result;
      return reply({ error: "invalid_result", field: invalid, ...details }, 422);
    }
    const rejected = result.errors.length > 0 && !result.scripts.length && !result.storyboards.length;
    await finishGrokJob(body.jobId, rejected ? "no_usable_output" : null, result, undefined, visibility);
    return reply({ accepted: true });
  } catch {
    return reply({ error: "unavailable" }, 503);
  }
}
