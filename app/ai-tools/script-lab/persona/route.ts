import { personaHandlers } from "@/lib/script-lab-persona-route";

export const runtime = "nodejs";
export const { GET, PATCH, POST } = personaHandlers("internal");
