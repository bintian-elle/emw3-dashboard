import "server-only";

import { createHash } from "node:crypto";
import { complianceCheckStatuses, type ComplianceReport } from "./script-lab-compliance";
import type { LocalizedText } from "./script-lab-project";
import { ruleCanBeSelected, type ScriptLabRule } from "./script-lab-rules";
import type { CombinationElement, SampleStoryboard } from "./script-lab-sample-batch";
import type { GeneratedScript, GeneratedStoryboard, ScriptTrendAttribution } from "./script-lab-video-jobs";

type RecordValue = Record<string, unknown>;
type Element = { dimension_code: string; value_code: string };
type Packet = {
  batch_id: string; run_id: string; rule_version: string | number; include_storyboard?: boolean;
  require_trend_attribution?: boolean;
  trend_references?: { title: string; url: string }[];
  rules: {
    dimensions: { code: string; layer: string; label: LocalizedText }[];
    variables: ScriptLabRule[]; active_constraints: ScriptLabRule[];
  };
  items: { item_id: string; fixed_elements?: Element[]; candidate_elements?: Element[]; candidate_combination?: CombinationElement[] }[];
};
const languages: Record<string, string> = { DE: "de", NL: "nl", FR: "fr", EN: "en", CH: "de", GB: "en", UK: "en", US: "en", ES: "es", IT: "it" };
const object = (value: unknown): value is RecordValue => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const string = (value: unknown, max = 4000): value is string => typeof value === "string" && !value.includes("\0") && value.length <= max;
const note = (value: unknown, max?: number): value is string => string(value, max) && !!value.trim();
const pair = (value: unknown): value is [string, string] => Array.isArray(value) && value.length === 2 && value.every(text => note(text, 12000));
function originalText(value: unknown): LocalizedText | undefined {
  const original = pair(value) ? value[0] : value;
  return note(original, 12000) ? [original, original] : undefined;
}
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

function logic(value: unknown): SampleStoryboard["logic"] | undefined {
  if (!object(value)) return;
  const context = originalText(value.context);
  const proof = originalText(value.proof);
  const check = originalText(value.check);
  if (context && proof && check) return { context, proof, check };
}

function combination(values: unknown, rules: Packet["rules"], fixed: Element[] = [], maxValues = 150): CombinationElement[] | undefined {
  if (!Array.isArray(values) || values.length > maxValues || !values.every(value => object(value) &&
    note(value.dimension_code, 80) && note(value.value_code, 120))) return;
  const elements: CombinationElement[] = [];
  for (const { dimension_code: key, value_code: code } of [...fixed, ...values] as Element[]) {
    const dimension = rules.dimensions.find(item => item.code === key && item.layer !== "constraints");
    const rule = rules.variables.find(item => item.dimension === key && item.code === code && ruleCanBeSelected(item));
    if (!dimension || !rule || fixed.some(item => item.dimension_code === key && item.value_code !== code)) return;
    if (!elements.some(item => item.key === key && item.code === code)) elements.push({ key, code, name: dimension.label, label: [rule.label_en || rule.label, rule.label] });
  }
  return elements;
}

function storyboard(value: unknown, rationale: SampleStoryboard["logic"], language: string, duration: number) {
  if (!object(value) || !Array.isArray(value.scenes) || !value.scenes.length || value.scenes.length > duration) return;
  let end = 0;
  const scenes: SampleStoryboard["scenes"] = [];
  for (const scene of value.scenes) {
    if (!object(scene) || !Number.isInteger(scene.startSeconds) || !Number.isInteger(scene.endSeconds) ||
      scene.startSeconds !== end || typeof scene.endSeconds !== "number" || scene.endSeconds <= end || scene.endSeconds > duration ||
      !string(scene.voiceover) || !string(scene.subtitle) || !note(scene.visualPrompt)) return;
    const visual = originalText(scene.visual);
    const purpose = originalText(scene.purpose);
    if (!visual || !purpose) return;
    scenes.push({ time: `${end}–${scene.endSeconds}s`, visual, purpose,
      voiceover: scene.voiceover, translation: "", subtitle: scene.subtitle,
      subtitleTranslation: "", visualPrompt: scene.visualPrompt });
    end = scene.endSeconds;
  }
  return end === duration ? { scenes, logic: rationale, language } : undefined;
}

function checks(value: unknown, rules: Packet["rules"], shotCount: number) {
  if (!object(value) || !Array.isArray(value.checks) || !value.checks.length || value.checks.length > 250) return;
  const entries: ComplianceReport["checks"] = [];
  const ids = new Set<string>();
  for (const check of value.checks) {
    if (!object(check) || !note(check.check_id, 120) || ids.has(check.check_id) ||
      (check.rule_id !== null && !rules.active_constraints.some(rule => rule.id === check.rule_id)) ||
      !complianceCheckStatuses.includes(check.status as typeof complianceCheckStatuses[number]) ||
      (check.field_path !== null && !note(check.field_path, 200)) ||
      (check.shot_no !== null && (typeof check.shot_no !== "number" || !Number.isInteger(check.shot_no) || check.shot_no < 1 || check.shot_no > shotCount)) ||
      !note(check.note, 3000) || !Array.isArray(check.evidence_refs) || check.evidence_refs.length > 30 ||
      !check.evidence_refs.every(ref => note(ref, 500))) return;
    ids.add(check.check_id);
    entries.push({ check_id: check.check_id, rule_id: check.rule_id as string | null, status: check.status as typeof complianceCheckStatuses[number],
      field_path: check.field_path, shot_no: check.shot_no, note: check.note, evidence_refs: check.evidence_refs });
  }
  return entries;
}

function* leaves(value: unknown): Generator<string> {
  if (typeof value === "string") yield value;
  else if (Array.isArray(value) || object(value)) for (const item of Object.values(value)) yield* leaves(item);
}

function hasProhibitedTerms(value: unknown, rules: ScriptLabRule[]) {
  const normalize = (text: string) => text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
  const texts = [...leaves(value)].map(normalize);
  return rules.filter(rule => rule.dimension === "BAN").some(rule => {
    const term = normalize(rule.code);
    if (!term) return false;
    const word = "[\\p{L}\\p{N}]";
    const latin = /\p{Script=Latin}/u;
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(`${latin.test(term[0]) ? `(?<!${word})` : ""}${escaped}${latin.test(term.at(-1)!) ? `(?!${word})` : ""}`, "u");
    const exceptions = (rule.fields.exc ?? "").split(";").map(normalize).filter(Boolean);
    return texts.some(text => pattern.test(exceptions.reduce((content, exception) => content.replaceAll(exception, " "), text)));
  });
}

export function expectedScriptLanguage(routing: Element[]) {
  const locale = routing.find(element => element.dimension_code === "LANG")?.value_code;
  const market = routing.find(element => element.dimension_code === "MKT")?.value_code;
  return locale ? languages[locale] ?? locale.toLowerCase() : market && languages[market];
}

function trendAttribution(packet: Packet, value: unknown): ScriptTrendAttribution[] | undefined {
  if (value === undefined && !packet.require_trend_attribution) return [];
  const available = new Map((packet.trend_references ?? []).map(trend => [trend.url, trend.title]));
  if (!Array.isArray(value) || value.length > available.size) return;
  const used = new Set<string>();
  const result: ScriptTrendAttribution[] = [];
  for (const entry of value) {
    if (!object(entry) || !note(entry.url, 2048) || !note(entry.title, 500) || !note(entry.reason, 1200) ||
        used.has(entry.url) || available.get(entry.url) !== entry.title || !URL.canParse(entry.url)) return;
    const url = new URL(entry.url);
    if (url.protocol !== "https:" || url.username || url.password) return;
    used.add(entry.url);
    result.push({ url: entry.url, title: entry.title, reason: entry.reason.trim() });
  }
  return result;
}

function videoArtifacts(packet: Packet, raw: unknown) {
  if (!Array.isArray(raw) || raw.length !== packet.items.length) return { invalid: "scripts", expected_count: packet.items.length };
  const byItem = new Map(raw.filter(object).map(item => [item.item_id, item]));
  const scripts: GeneratedScript[] = [];
  const storyboards: GeneratedStoryboard[] = [];
  const errors: { item_id: string; code: string }[] = [];
  for (const [index, item] of packet.items.entries()) {
    const output = byItem.get(item.item_id);
    const invalid = (field: string) => ({ invalid: field, item_id: item.item_id });
    if (!output) return invalid("item_id");
    const artifactId = `${packet.batch_id}-${index + 1}`;
    const rationale = logic(output.rationale);
    const elements = item.candidate_combination ?? (item.candidate_elements
      ? combination(item.candidate_elements, packet.rules, [], 1110)
      : combination(output.used_elements, packet.rules, item.fixed_elements));
    const routing = item.candidate_elements
      ? combination(item.fixed_elements ?? [], packet.rules) : elements;
    const durationCode = routing?.find(element => element.key === "LEN")?.code ?? "L30";
    const duration = /^L\d{1,3}$/.test(durationCode) ? Number(durationCode.slice(1)) : 30;
    const expectedLanguage = expectedScriptLanguage((routing ?? []).map(element => ({ dimension_code: element.key, value_code: element.code })));
    if (!rationale) return invalid("rationale");
    if (!elements) return invalid("used_elements");
    if (!string(output.language, 12) || !/^[a-z]{2,3}(?:-[A-Z]{2})?$/.test(output.language) ||
      (expectedLanguage && output.language.split("-")[0] !== expectedLanguage.split("-")[0])) {
      return { ...invalid("language"), expected_language: expectedLanguage };
    }
    const board = storyboard(output.storyboard, rationale, output.language, duration);
    if (packet.include_storyboard && !board) return { ...invalid("storyboard.scenes"), expected_duration_seconds: duration };
    const audit = checks(output.compliance, packet.rules, board?.scenes.length ?? 0);
    if (!audit) return invalid("compliance.checks");
    const title = originalText(output.title);
    if (!title) return invalid("title");
    const hook = object(output.copy) && originalText(output.copy.hook);
    const body = object(output.copy) && originalText(output.copy.body);
    const cta = object(output.copy) && originalText(output.copy.cta);
    if (!hook || !body || !cta) return invalid("copy");
    const copy = { hook, body, cta };
    const references = trendAttribution(packet, output.trend_references_used);
    if (!references) return invalid("trend_references_used");
    if (hasProhibitedTerms({ title, copy, scenes: board?.scenes }, packet.rules.active_constraints)) {
      errors.push({ item_id: item.item_id, code: "prohibited_terms" });
      continue;
    }
    const revision = digest({ title, copy, rationale, board, ...(references.length && { references }) });
    const boardRevision = board && digest(board);
    const report: ComplianceReport = {
      status: "completed", run_id: packet.run_id, batch_id: packet.batch_id, item_id: item.item_id,
      artifact_kind: "script", artifact_id: artifactId, artifact_revision: revision,
      rule_version: String(packet.rule_version), ...(boardRevision ? { storyboard_revision: boardRevision } : {}), checks: audit,
    };
    scripts.push({ id: artifactId, revision, pain: title, language: output.language,
      copy, rationale, combination: elements, compliance: report,
      ...(references.length > 0 && { trend_references_used: references }) });
    if (board && boardRevision) storyboards.push({ id: `${artifactId}-storyboard`, revision: boardRevision,
      script_id: artifactId, script_revision: revision, storyboard: board, compliance_in_script: true });
  }
  return { scripts, storyboards, errors };
}

export function parseGrokResult(params: RecordValue, body: RecordValue) {
  return videoArtifacts(params as unknown as Packet, body.scripts);
}
