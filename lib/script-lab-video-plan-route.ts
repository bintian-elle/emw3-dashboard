import { NextResponse, type NextRequest } from "next/server";
import { isLocalScriptLabHost } from "@/lib/script-lab-host";
import { listInternalVideoReferences, suggestInternalVideoPlan } from "@/lib/script-lab-internal-plan";
import { hasGrokConfiguration } from "@/lib/script-lab-grok-store";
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
      generationProvider: visibility === "public" && !hasGrokConfiguration() ? "chatgpt" : "grok" });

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
    return reply(await suggestInternalVideoPlan(input, request.signal, visibility));
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    if (error instanceof SyntaxError) return reply({ error: "invalid_request" }, 400);
    if (code === "reference_unavailable" || code === "persona_unavailable") return reply({ error: code }, 409);
    return reply({ error: code === "invalid_ai_plan" ? code : "planner_unavailable" }, 503);
  }
}
