import { personaHandlers } from "@/lib/script-lab-persona-route";

export const runtime = "nodejs";
export const { PATCH, POST } = personaHandlers("internal");
