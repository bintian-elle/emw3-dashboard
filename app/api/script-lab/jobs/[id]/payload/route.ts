import { grokPrivateReply as reply, validGrokCallbackSecret } from "@/lib/script-lab-grok-auth";
import { getGrokTask, scriptGrokCallbackUrl } from "@/lib/script-lab-grok-store";
import { videoIdPattern } from "@/lib/script-lab-video-jobs";

export const runtime = "nodejs";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!validGrokCallbackSecret(request)) return reply({ error: "unauthorized" }, 401);
  const { id } = await params;
  if (!videoIdPattern.test(id)) return reply({ error: "invalid_request" }, 400);
  try {
    const task = await getGrokTask(id, "public");
    if (!task || task.kind !== "script") return reply({ error: "job_not_found" }, 404);
    if (task.status !== "pending") return reply({ error: "job_not_pending" }, 410);
    return reply({ jobId: id, callbackUrl: scriptGrokCallbackUrl, params: task.params });
  } catch {
    return reply({ error: "unavailable" }, 503);
  }
}
