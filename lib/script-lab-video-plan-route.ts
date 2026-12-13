import { NextResponse, type NextRequest } from "next/server";
import { isLocalScriptLabHost } from "@/lib/script-lab-host";
import { listInternalVideoReferences, suggestInternalVideoPlan } from "@/lib/script-lab-internal-plan";
import { suggestGrokPlan } from "@/lib/script-lab-grok-plan";
import { getVideoActor } from "@/lib/script-lab-video-actor";
import { parsePlan, videoChatUpload, type VideoChatMessage } from "@/lib/script-lab-video-plan";

const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function getVideoPlan(request: NextRequest, visibility: "public" | "internal") {
  try {
    if (visibility === "internal" && !await getVideoActor(visibility, request.headers.get("host") ?? "")) {
      return reply({ error: "forbidden" }, 403);
    }
    return reply({ ...await listInternalVideoReferences(visibility),
      generationProvider: "grok" });

  } catch {
    return reply({ error: "unavailable" }, 503);
  }
}

export async function postVideoPlan(request: NextRequest, visibility: "public" | "internal") {
  const host = request.headers.get("host") ?? "";
  if (request.headers.get("origin") !== `${isLocalScriptLabHost(host) ? "http" : "https"}://${host}`) return reply({ error: "forbidden" }, 403);
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return reply({ error: "invalid_request" }, 415);
  try {
    if (!await getVideoActor(visibility, host)) return reply({ error: "forbidden" }, 403);
    const text = await request.text();
    if (text.length > 128_000) return reply({ error: "invalid_request" }, 413);
    const body: unknown = JSON.parse(text);
    if (!body || typeof body !== "object" || !("messages" in body) || !("plan" in body)) return reply({ error: "invalid_request" }, 400);
    const messages = body.messages as VideoChatMessage[];
    const plan = parsePlan(body.plan);
    if (!plan || !Array.isArray(messages) || messages.length < 1 || messages.length > 21 || messages.at(-1)?.role !== "user" ||
        !messages.every(entry => entry && ["assistant", "user"].includes(entry.role) && typeof entry.text === "string" &&
          entry.text.trim() && entry.text.length <= 3500 && (entry.attachments === undefined ||
          entry.role === "user" && Array.isArray(entry.attachments) && entry.attachments.length <= videoChatUpload.maxFiles &&
          entry.attachments.every(file => file && typeof file.name === "string" && file.name.length <= 180 &&
            typeof file.content === "string" && Boolean(file.content.trim()) && file.content.length <= videoChatUpload.maxCharacters)))) return reply({ error: "invalid_request" }, 400);
    const input = { ...plan, messages };
    const suggest = "provider" in body && body.provider === "grok" ? suggestGrokPlan : suggestInternalVideoPlan;
    if (request.headers.get("x-script-lab-keepalive") === "1") {
      const encoder = new TextEncoder();
      const controller = new AbortController();
      const signal = AbortSignal.any([request.signal, controller.signal]);
      return new Response(new ReadableStream({
        start(stream) {
          const heartbeat = () => stream.enqueue(encoder.encode("\n"));
          heartbeat();
          const interval = setInterval(heartbeat, 10_000);
          const stop = () => clearInterval(interval);
          signal.addEventListener("abort", stop, { once: true });
          void suggest(input, signal, visibility)
            .catch(error => ({ error: videoPlanError(error) }))
            .then(result => {
              stop();
              if (signal.aborted) return;
              stream.enqueue(encoder.encode(JSON.stringify(result)));
              stream.close();
            }).finally(() => signal.removeEventListener("abort", stop));
        },
        cancel() { controller.abort(); },
      }), { headers: {
        "Content-Type": "application/json",
        "Cache-Control": "private, no-store, no-transform",
        "X-Accel-Buffering": "no",
      } });
    }
    return reply(await suggest(input, request.signal, visibility));
  } catch (error) {
    if (error instanceof SyntaxError) return reply({ error: "invalid_request" }, 400);
    const code = videoPlanError(error);
    return reply({ error: code }, code === "reference_unavailable" || code === "persona_unavailable" ? 409 : 503);
  }
}

function videoPlanError(error: unknown) {
  const code = error instanceof Error ? error.message : "";
  return ["reference_unavailable", "persona_unavailable", "invalid_ai_plan", "planner_timeout", "grok_plan_not_configured", "grok_plan_failed"].includes(code)
    ? code : "planner_unavailable";
}
