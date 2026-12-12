import type { TrendSource } from "./script-lab-trends";

export type VideoDirection = { title: string; brief: string; count: number; ruleIds: string[] };
export type VideoPlan = { directions: VideoDirection[]; ruleIds: string[]; exampleIds: string[]; trendIds: string[]; personaId?: string };
export type VideoChatAttachment = { name: string; content: string };
export type OriginalPlanAttachment = VideoChatAttachment & { message_index: number };
export const videoChatUpload = { maxFiles: 3, maxCharacters: 4000, maxBytes: 16000, accept: ".txt,.md,.csv,.json" };
export type VideoChatMessage = { role: "user" | "assistant"; text: string; attachments?: VideoChatAttachment[] };
export type VideoReferenceOption = { id: string; title: string; detail: string; source: "example" | TrendSource };
export type VideoReferenceOptions = { examples: VideoReferenceOption[]; trends: VideoReferenceOption[]; personas?: { id: string; name: string }[]; generationProvider?: "chatgpt" | "grok" };

export const originalRequirementsLimit = 20;
export const originalRequirementLength = 2000;

export const creativeDirectionLimit = 160;

export function summarizeCreativeDirection(brief: string) {
  const line = brief.trim().split(/\r?\n/, 1)[0];
  const sentence = line.match(/^.*?(?:[。！？]|[.!?](?=\s|$))/u)?.[0] ?? line;
  const characters = Array.from(sentence);
  return characters.length > creativeDirectionLimit
    ? characters.slice(0, creativeDirectionLimit - 1).join("").trimEnd() + "…"
    : sentence;
}

export const maxPlannedScripts = 1000;
export const maxDirectionCount = maxPlannedScripts;

export function planCount(directions: VideoDirection[]) {
  return directions.reduce((total, direction) => total + direction.count, 0);
}

export function sharedExampleReferenceId(id: string) {
  return id.replace(/^(?:internal|public):/, "biceek:");
}

export function sharedTrendReferenceId(id: string) {
  return id.replace(/^instagram:bikecommuting:(\d+)$/, "instagram:$1");
}

export function parsePlan(input: unknown): VideoPlan | null {
  if (!input || typeof input !== "object") return null;
  const { directions, ruleIds, exampleIds, trendIds, personaId } = input as VideoPlan;
  const ids = (values: unknown, max: number) => Array.isArray(values) && values.length <= max &&
    values.every(value => typeof value === "string" && value.length > 0 && value.length <= 250) &&
    new Set(values).size === values.length;
  if (!ids(ruleIds, 1000) || !ids(exampleIds, 500) || !ids(trendIds, 500) ||
      !Array.isArray(directions) || directions.length < 1 || directions.length > maxDirectionCount) return null;
  if (!directions.every(direction => direction && typeof direction.title === "string" && direction.title.trim() && direction.title.length <= 100 &&
    typeof direction.brief === "string" && direction.brief.trim() && direction.brief.length <= 1500 &&
    Number.isInteger(direction.count) && direction.count >= 1 && direction.count <= maxPlannedScripts &&
    ids(direction.ruleIds, 100))) return null;
  if (planCount(directions) > maxPlannedScripts) return null;
  if (personaId !== undefined && (typeof personaId !== "string" || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(personaId))) return null;
  return { ruleIds, exampleIds: [...new Set(exampleIds.map(sharedExampleReferenceId))], trendIds: [...new Set(trendIds.map(sharedTrendReferenceId))], ...(personaId ? { personaId } : {}),
    directions: directions.map(({title, brief, count, ruleIds}) => ({
    title: title.trim(), brief: brief.trim(), count, ruleIds,
  })) };
}
