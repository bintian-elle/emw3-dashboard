import { directVideoPlanEdit } from "./script-lab-plan-edits";
import "server-only";

import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { exampleReferenceKey, listExamples, loadExampleReferences } from "./script-lab-examples";
import { loadPersonaExamples, loadScriptPersona } from "./script-lab-persona-store";
import { complianceSelfCheckStage } from "./script-lab-review";
import { listScriptLabLibrary } from "./script-lab-rule-store";
import { ruleCanBeSelected } from "./script-lab-rules";
import { loadScriptLabProject, type ScriptLabVisibility } from "./script-lab-store";
import type { TrendItem } from "./script-lab-trends";
import { loadTrendFeed } from "./script-lab-trend-store";
import { parsePlan, planCount, summarizeCreativeDirection, sharedExampleReferenceId, type VideoChatMessage, type VideoPlan } from "./script-lab-video-plan";

const routingDimensions = new Set(["MKT", "LANG", "PLT", "LEN"]);
const marketLanguages: Record<string, string[]> = { DE: ["DE"], NL: ["NL"], FR: ["FR"], EN: ["EN"], CH: ["DE", "FR", "IT"], ES: ["ES"], IT: ["IT"] };
const examplePrefix = "biceek:";


function isScriptTrend(item: TrendItem): boolean {
  if (item.weekly) return Boolean(item.weekly.analysis.trim());
  if (item.source === "google") return Boolean(item.searchAnalysis?.scriptUse?.some(text => text.trim()));
  return item.analysisBasis === "video" &&
    Boolean(item.videoAnalysis && (item.videoAnalysis.sourceBreakdown || item.takeaway?.some(text => text.trim())));
}

export async function listInternalVideoReferences(visibility: ScriptLabVisibility = "internal") {
  const [examples, feed, personas] = await Promise.all([listExamples(visibility), loadTrendFeed(), loadPersonaExamples(visibility)]);
  return {
    personas: personas.map(({ id, profile }) => ({ id, name: profile.character.name })),
    examples: examples.filter(row => !row.video || row.video.analysis).map(row => ({
      id: `${examplePrefix}${exampleReferenceKey(row.batch_id, row.script_id)}`,
      title: row.title[1] || row.title[0],
      detail: row.video ? "Biceek" : "Script Lab", source: "example" as const,
    })),
    trends: feed.items.filter(isScriptTrend).map(({ id, title, source, market, kind, rank, publishedAt, observedAt, weekly }) => ({
      id, title, source, detail: [weekly?.platform === "instagram" ? "Instagram" : weekly ? "TikTok" : undefined, weekly?.category, market,
        kind === "ad" ? "Top Ads" : undefined, rank != null ? `#${rank}` : undefined, (publishedAt ?? observedAt)?.slice(0, 10)]
        .filter(Boolean).join(" · "),
    })),
  };
}

async function loadReferences(plan: Pick<VideoPlan, "exampleIds" | "trendIds">, visibility: ScriptLabVisibility, strict = true) {
  const keys = new Set(plan.exampleIds.map(sharedExampleReferenceId)
    .filter(key => key.startsWith(examplePrefix)).map(key => key.slice(examplePrefix.length)));
  const [examples, feed] = await Promise.all([
    keys.size ? loadExampleReferences(visibility, keys) : [],
    plan.trendIds.length ? loadTrendFeed() : null,
  ]);
  const trends = (feed?.items ?? []).filter(item => isScriptTrend(item) && plan.trendIds.includes(item.id)).map(item => ({
    title: item.title, source: item.weekly?.platform ?? item.source, market: item.market, url: item.url,
    hook: item.hook ?? (item.weekly ? [item.title, item.title] : undefined),
    takeaway: item.takeaway ?? (item.weekly ? [item.weekly.analysis, item.weekly.analysis] : undefined), search_analysis: item.searchAnalysis,
  }));
  return !strict || (examples.length === plan.exampleIds.length && trends.length === plan.trendIds.length) ? { examples, trends } : null;
}

export async function prepareInternalVideoPlan(plan: VideoPlan, runId: string, visibility: ScriptLabVisibility = "internal") {
  const [project, library, references, persona] = await Promise.all([
    loadScriptLabProject(visibility), listScriptLabLibrary(visibility), loadReferences(plan, visibility),
    plan.personaId ? loadScriptPersona(plan.personaId, visibility) : undefined,
  ]);
  if (!project) return { error: "project_unavailable" } as const;
  if (!references) return { error: "reference_unavailable" } as const;
  if (plan.personaId && !persona) return { error: "persona_unavailable" } as const;
  const dimensions = new Map(library.dimensions.map(dimension => [dimension.code, dimension]));
  const variables = library.rules.filter(rule => dimensions.get(rule.dimension)?.layer !== "constraints" && ruleCanBeSelected(rule));
  const byId = new Map(variables.map(rule => [rule.id, rule]));
  const allIds = new Set([...plan.ruleIds, ...plan.directions.flatMap(direction => direction.ruleIds)]);
  const libraryIds = new Set(library.rules.map(rule => rule.id));
  if ([...allIds].some(id => !libraryIds.has(id)) || plan.directions.some(direction => direction.ruleIds.some(id => !byId.has(id)))) {
    return { error: "selection_changed" } as const;
  }
  const referenceElements = (ids: string[]) => [...new Set(ids)].flatMap(id => {
    const rule = byId.get(id);
    return rule ? [{ layer_code: dimensions.get(rule.dimension)!.layer, dimension_code: rule.dimension, value_code: rule.code, label: rule.label }] : [];
  });

  // All current safety and evidence rules come from the server's library.
  const activeConstraints = library.rules.filter(rule => dimensions.get(rule.dimension)?.layer === "constraints" && ruleCanBeSelected(rule));
  const shared = referenceElements(plan.ruleIds);
  const items = plan.directions.flatMap(direction => {
    const preferred = referenceElements(direction.ruleIds);
    const options = [...preferred, ...shared];
    const route = (axis: string) => {
      const specific = preferred.filter(element => element.dimension_code === axis);
      return specific.length ? specific : options.filter(element => element.dimension_code === axis);
    };
    return Array.from({ length: direction.count }, (_, variant) => {
      const selected = [...routingDimensions].flatMap(axis => {
        const choices = route(axis);
        return choices.length ? [choices[variant % choices.length]] : [];
      });
      const market = selected.find(element => element.dimension_code === "MKT")?.value_code;
      const language = selected.find(element => element.dimension_code === "LANG");
      // Prefer a selected compatible language when choices span different markets.
      const compatible = language && market && marketLanguages[market] && !marketLanguages[market].includes(language.value_code)
        ? route("LANG").find(element => marketLanguages[market].includes(element.value_code)) : language;
      const routing = [...selected.filter(element => element.dimension_code !== "LANG"), ...(compatible ? [compatible] : [])];
      const references = referenceElements([...direction.ruleIds, ...plan.ruleIds]);
      return {
        candidate_elements: [...references, ...routing],
        creative_direction: { title: direction.title, brief: direction.brief, variant: variant + 1, total: direction.count },
        reference_elements: references,
        selected_elements: routing, fixed_elements: routing, baseline_script_id: null,
      };
    });
  });
  const directionTitles = plan.directions.map(direction => direction.title).join(" × ");
  return { payload: {
    schema_version: 1, output_contract: "script-lab-v1", creative_plan: true,
    project_id: project.slug, project_name: project.brand, product_name: project.product,
    ...(persona ? { persona } : {}),
    project_instructions: project.workspace.videoBrief ?? null, approved_product_claims: project.workspace.approvedProductClaims ?? [],
    run_id: runId, batch_id: runId, mode: "script" as const, include_storyboard: true,
    output_count: planCount(plan.directions), combination: [directionTitles, directionTitles],
    excluded_count: 0, rule_version: library.version, compliance_self_check_stage: complianceSelfCheckStage,
    baseline_script_id: null, baseline_script: null, excellent_examples: references.examples, trend_references: references.trends,
    selected_elements: shared, rules: { dimensions: library.dimensions, variables: library.rules, active_constraints: activeConstraints },
    items: items.map((item, idx) => ({ ...item, item_id: `${runId}:${idx + 1}` })),
  } };
}

function invokePlanner(input: unknown, signal: AbortSignal) {
  return new Promise<unknown>((accept, reject) => {
    const worker = spawn("python3", [process.env.SCRIPT_LAB_PLANNER_ENTRY || resolve("scripts/script-lab/ai-video.py"), "--plan"], {
      stdio: ["pipe", "pipe", "pipe"], signal, timeout: 100_000,
    });
    let output = "";
    let diagnostic = "";
    worker.stderr.setEncoding("utf8").on("data", (chunk: string) => { diagnostic = (diagnostic + chunk).slice(-512); });
    worker.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      output += chunk;
      if (output.length > 64_000) worker.kill();
    });
    worker.on("error", reject);
    worker.stdin.on("error", reject);
    worker.on("close", code => {
      if (code !== 0) return reject(new Error(diagnostic.includes("planner_timeout") ? "planner_timeout" : "planner_unavailable"));
      try { accept(JSON.parse(output)); } catch (error) { reject(error); }
    });
    worker.stdin.end(JSON.stringify(input));
  });
}

async function prepareInternalVideoSuggestion(input: VideoPlan & { messages: VideoChatMessage[] }, visibility: ScriptLabVisibility,
  allowed: Awaited<ReturnType<typeof listScriptLabLibrary>>["rules"],
) {
  const [project, references, persona] = await Promise.all([
    loadScriptLabProject(visibility), loadReferences(input, visibility, false),
    input.personaId ? loadScriptPersona(input.personaId, visibility) : undefined,
  ]);
  if (!references) throw new Error("reference_unavailable");
  if (!project) throw new Error("project_unavailable");
  if (input.personaId && !persona) throw new Error("persona_unavailable");
  const allowedIds = new Set(allowed.map(rule => rule.id));
  return {
    project: { brand: project.brand, product: project.product, instructions: project.workspace.videoBrief },
    ...(persona ? { persona } : {}),
    rules: allowed.map(({ id, code, dimension, label, label_en, notes }) => ({ id, code, dimension, label, label_en, notes })),
    messages: input.messages, draft: input.directions.map(direction => ({
      ...direction, ruleIds: direction.ruleIds.filter(id => allowedIds.has(id)),
    })), selected: input.ruleIds.filter(id => allowedIds.has(id)),
    references,
  };
}

export async function suggestInternalVideoPlan(input: VideoPlan & { messages: VideoChatMessage[] }, signal: AbortSignal, visibility: ScriptLabVisibility = "internal") {
  const library = await listScriptLabLibrary(visibility);
  const dimensions = new Map(library.dimensions.map(row => [row.code, row]));
  const allowed = library.rules.filter(rule => dimensions.get(rule.dimension)?.layer !== "constraints" && ruleCanBeSelected(rule));
  const latest = input.messages.at(-1);
  if (latest && !latest.attachments?.length) {
    const previous = input.messages.at(-2);
    const direct = directVideoPlanEdit(latest.text, input, allowed, previous?.role === "assistant" ? previous.text : undefined);
    if (direct) return direct;
  }
  const context = await prepareInternalVideoSuggestion(input, visibility, allowed);
  const raw = process.env.SCRIPT_LAB_PLANNER_TRANSPORT === "bridge" || process.env.NODE_ENV === "production"
    ? await (await import("./script-lab-planner-bridge")).invokeBridgeVideoPlanner(context, signal)
    : await invokePlanner(context, signal);
  if (!raw || typeof raw !== "object") throw new Error("invalid_ai_plan");
  const result = raw as { kind?: unknown; reply?: unknown; ruleIds?: unknown; directions?: unknown };
  if (typeof result.reply !== "string" || !result.reply.trim() || result.reply.length > 3500) throw new Error("invalid_ai_plan");
  if (result.kind === "question") return { kind: "question" as const, reply: result.reply };
  const plan = parsePlan({ ...result, exampleIds: input.exampleIds, trendIds: input.trendIds, personaId: input.personaId });
  const ids = new Set(context.rules.map(rule => rule.id));
  if (result.kind !== "plan" || !plan || [...plan.ruleIds, ...plan.directions.flatMap(direction => direction.ruleIds)].some(id => !ids.has(id))) {
    throw new Error("invalid_ai_plan");
  }
  return { kind: "plan" as const, reply: result.reply, plan: { ...plan, directions: plan.directions.map(direction => ({
    ...direction, brief: summarizeCreativeDirection(direction.brief),
  })) } };
}
