export const manualExampleBatch = "manual-script";

export type ManualExample = { title: string; hook: string; body: string; cta: string; storyboard: string; notes: string };

export function parseTextExample(value: unknown): ManualExample | null {
  if (!value || typeof value !== "object") return null;
  const input = value as Record<string, unknown>;
  const limits = { title: 200, hook: 2500, body: 10000, cta: 2500, storyboard: 10000, notes: 3000 };
  for (const [key, max] of Object.entries(limits)) {
    const text = input[key];
    if (typeof text !== "string" || text.length > max || text.includes("\0")) return null;
  }
  const { title, hook, body, cta, storyboard, notes } = input as ManualExample;
  if (!title.trim() || !body.trim()) return null;
  return { title: title.trim(), hook: hook.trim(), body: body.trim(), cta: cta.trim(), storyboard: storyboard.trim(), notes: notes.trim() };
}
