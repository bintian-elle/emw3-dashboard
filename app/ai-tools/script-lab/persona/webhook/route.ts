import { personaWebhookHandlers } from "@/lib/script-lab-persona-webhook-route";

export const runtime = "nodejs";
export const { GET, POST } = personaWebhookHandlers("internal");
