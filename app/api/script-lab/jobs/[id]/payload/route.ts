import { grokPrivateReply as reply, validGrokCallbackSecret } from "@/lib/script-lab-grok-auth";
import { grokPlanPayload } from "@/lib/script-lab-grok-plan";
import { getGrokTask, scriptGrokCallbackUrl } from "@/lib/script-lab-grok-store";
import { videoIdPattern } from "@/lib/script-lab-video-jobs";

export const runtime = "nodejs";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!validGrokCallbackSecret(request)) return reply({ error: "unauthorized" }, 401);
  const { id } = await params;
  if (!videoIdPattern.test(id)) return reply({ error: "invalid_request" }, 400);
  if (new URL(request.url).searchParams.get("mode") === "rule-recommendation") {
    const payload = grokPlanPayload(id);
    return payload ? reply({ jobId: id, params: payload }) : reply({ error: "job_not_found" }, 404);
  }
  try {
    const task = await getGrokTask(id, "public");
    if (!task || task.kind !== "script") return reply({ error: "job_not_found" }, 404);
    if (task.status !== "pending") return reply({ error: "job_not_pending" }, 410);
    return reply({ jobId: id, callbackUrl: scriptGrokCallbackUrl, params: task.params });
  } catch {
    return reply({ error: "unavailable" }, 503);
  }
}
