import { NextResponse } from "next/server";
import { getGrokJob } from "@/lib/script-lab-grok-store";
import { getVideoActor } from "@/lib/script-lab-video-actor";
import { videoIdPattern } from "@/lib/script-lab-video-jobs";

export const runtime = "nodejs";
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!videoIdPattern.test(id)) return reply({ error: "job_not_found" }, 404);
  try {
    const actor = await getVideoActor("internal", request.headers.get("host") ?? "");
    if (!actor) return reply({ error: "unauthorized" }, 401);
    const job = await getGrokJob(id, actor.email);
    return job ? reply(job) : reply({ error: "job_not_found" }, 404);
  } catch {
    return reply({ error: "unavailable" }, 503);
  }
}
