import { readGrokJob } from "@/lib/script-lab-grok-job-route";

export const runtime = "nodejs";
export const GET = (request: Request, context: { params: Promise<{ id: string }> }) =>
  readGrokJob(request, context, "internal");
