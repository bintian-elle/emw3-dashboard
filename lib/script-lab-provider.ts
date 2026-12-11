export type ScriptLabProvider = "grok" | "chatgpt";
export const defaultScriptLabProvider: ScriptLabProvider = "grok";

export function parseScriptLabProvider(value: unknown): ScriptLabProvider | null {
  if (value === undefined || value === null) return defaultScriptLabProvider;
  return value === "grok" || value === "chatgpt" ? value : null;
}

export type ScriptJobKind = "script" | "storyboard" | "plan" | "persona" | "video_example";
export type ScriptJobStatus = {
  jobId: string;
  status: "pending" | "done" | "failed";
  result?: unknown;
  error?: string;
  createdAt: string;
  updatedAt: string;
};
