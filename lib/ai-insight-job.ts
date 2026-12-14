export type InsightPeriod = {
  presetLabel?: string;
  range: { start: string; end: string };
  comparison: { start: string; end: string };
};

/** Language-independent identity: both tabs share one analysis and snapshot. */
export function bilingualInsightJobId(input: InsightPeriod) {
  const prefix=input.presetLabel==="Last Week (Tue–Mon)"?"summary:bilingual:closed-week":"summary:bilingual";
  return `${prefix}:${input.range.start}:${input.range.end}:${input.comparison.start}:${input.comparison.end}`;
}
