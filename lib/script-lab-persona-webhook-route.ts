import { NextResponse, type NextRequest } from "next/server";
import { getVideoActor } from "@/lib/script-lab-video-actor";
import type { ScriptLabVisibility } from "@/lib/script-lab-store";
import { isLocalScriptLabHost } from "@/lib/script-lab-host";
import { personaWebhookAdmin, personaWebhookStatus, savePersonaWebhook } from "@/lib/script-lab-persona-webhook";

const reply = (body: object, status = 200) => NextResponse.json(body, {
  status, headers: { "Cache-Control": "private, no-store" },
});
const validId = (id: unknown): id is string => typeof id === "string" && /^[a-z0-9_-]{1,100}$/i.test(id);

export function personaWebhookHandlers(visibility: ScriptLabVisibility) {
  async function admin(request: NextRequest) {
    const actor = await getVideoActor(visibility, request.headers.get("host") ?? "");
    const email = actor?.email.trim().toLowerCase();
    return email === personaWebhookAdmin ? email : undefined;
  }

  async function GET(request: NextRequest) {
    if (!await admin(request)) return reply({ error: "forbidden" }, 403);
    const id = request.nextUrl.searchParams.get("id");
    if (!validId(id)) return reply({ error: "invalid_persona" }, 400);
    try {
      return reply({ status: await personaWebhookStatus(id) });
    } catch {
      return reply({ error: "configuration_unavailable" }, 503);
    }
  }

  async function POST(request: NextRequest) {
    const host = request.headers.get("host") ?? "";
    const actor = await admin(request);
    if (!actor || request.headers.get("origin") !== `${isLocalScriptLabHost(host) ? "http" : "https"}://${host}`) {
      return reply({ error: "forbidden" }, 403);
    }
    if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return reply({ error: "invalid_configuration" }, 415);
    if (Number(request.headers.get("content-length")) > 8192) return reply({ error: "invalid_configuration" }, 413);
    try {
      const raw = await request.text();
      if (raw.length > 8192) return reply({ error: "invalid_configuration" }, 413);
      const { id, url, key } = JSON.parse(raw) ?? {};
      if (!validId(id) || typeof url !== "string" || !url.trim() || url.length > 4096 || typeof key !== "string") {
        return reply({ error: "invalid_configuration" }, 400);
      }
      const status = await savePersonaWebhook(id, url.trim(), key.trim().replace(/^Bearer\s+/i, ""), actor);
      if (status === "configured" || status === "environment") return reply({ status });
      return reply({ error: status }, status === "persona_not_found" ? 404 : 400);
    } catch (error) {
      return error instanceof SyntaxError ? reply({ error: "invalid_configuration" }, 400) : reply({ error: "configuration_unavailable" }, 503);
    }
  }

  return { GET, POST };
}
