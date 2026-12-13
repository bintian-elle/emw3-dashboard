import { ruleCanBeSelected, ruleDimensions, type ScriptLabRule } from "./script-lab-rules";
import { maxPlannedScripts, parsePlan, type VideoPlan } from "./script-lab-video-plan";

const simpleCounts: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
const marketCommand = /^(?:请)?(?:把|将)?(?:目标)?市场(?:改为|改成|切换到|设为|选择|选|用|是)?\s*[:：]?\s*(.*)$/i;
const englishMarketCommand = /^(?:please\s+)?(?:set|change|switch)\s+(?:the\s+)?(?:target\s+)?market\s+(?:to\s+)?(.*)$/i;
const scriptCountCommand = /^(?:(?:请)?(?:把|将)?剧本(?:数量|条数)?(?:改成|改为|设为|调整到)?\s*|(?:请)?(?:只)?(?:要|生成)\s*)(\d+|[一二两三四五六七八九十])\s*(?:条|个)?(?:剧本)?$/;
const englishCountCommand = /^(?:please\s+)?(?:(?:set|change)\s+(?:the\s+)?script\s+count\s+to\s+(\d+)|(?:plan|generate)\s+(\d+)\s+scripts?)$/i;
const ukAliases = new Set(["uk", "gb", "united kingdom", "britain", "英国"]);
const ruleToggleCommand = /^(?:请\s*)?(勾选|选中|取消勾选|取消选中|select|check|unselect|uncheck)\s*[：:]?\s*(.+)$/i;
const ruleReplaceCommand = /^(?:请)?(?:把|将)?(.+?)\s*(?:改为|改成|设为|换成)\s*(.+)$/;
const englishRuleReplaceCommand = /^(?:please\s+)?(?:set|change)\s+(?:the\s+)?(.+?)\s+to\s+(.+)$/i;

type DraftEdit = { kind: "plan"; reply: string; plan: VideoPlan } | { kind: "question"; reply: string };

export function directVideoPlanEdit(text: string, draft: VideoPlan, rules: readonly ScriptLabRule[], previousReply?: string): DraftEdit | undefined {
  const zh = /[\u3400-\u9fff]/.test(text);
  const question = (english: string, chinese: string): DraftEdit => ({ kind: "question", reply: zh ? chinese : english });
  const changes = text.trim().split(/[，,；;。.!！]+/).map(piece => piece.trim()).filter(Boolean);
  const marketRules = rules.filter(rule => rule.dimension === "MKT" && ruleCanBeSelected(rule));
  const selectable = rules.filter(rule => rule.dimension !== "MKT" &&
    !ruleDimensions.some(dimension => dimension.code === rule.dimension && dimension.layer === "constraints") && ruleCanBeSelected(rule));
  const edited = new Map<string, boolean>();
  const replacedDimensions = new Set<string>();
  const ruleUpdates: string[] = [];
  let market: ScriptLabRule | undefined;
  let count: number | undefined;

  if (!changes.length) return undefined;
  for (const raw of changes) {
    const answeringMarket = changes.length === 1 && ["Which target market should I use?", "你想把目标市场改成哪个？"].includes(previousReply ?? "");
    const answeringCount = changes.length === 1 && /^(How many scripts should I plan|请确认剧本条数)/.test(previousReply ?? "") &&
      /^\d+$/.test(raw);
    const change = answeringMarket ? (zh ? `市场改为 ${raw}` : `set market to ${raw}`)
      : answeringCount ? (zh ? `生成 ${raw} 条` : `generate ${raw} scripts`) : raw;
    const requestedMarket = marketCommand.exec(change) ?? englishMarketCommand.exec(change);
    if (requestedMarket) {
      const key = requestedMarket[1].trim().replace(/市场$/, "").trim().toLowerCase();
      if (!key || /[?？]/.test(key)) return question("Which target market should I use?", "你想把目标市场改成哪个？");
      market = marketRules.find(rule => [rule.label, rule.label_en || "", rule.code].some(value => value.toLowerCase() === key) ||
        (rule.code === "EN" && ukAliases.has(key)));
      if (!market) return undefined;
      continue;
    }
    const requestedCount = scriptCountCommand.exec(change) ?? englishCountCommand.exec(change);
    if (!requestedCount) {
      const toggle = ruleToggleCommand.exec(change);
      const replacement = ruleReplaceCommand.exec(change) ?? englishRuleReplaceCommand.exec(change);
      const dimensionName = replacement?.[1].trim().replace(/变量$/, "").trim().toLowerCase();
      const dimension = dimensionName && ruleDimensions.find(item => item.code.toLowerCase() === dimensionName ||
        item.label.some(label => label.toLowerCase() === dimensionName));
      if (!toggle && !dimension) return undefined;
      const name = (toggle?.[2] ?? replacement?.[2])?.trim().replace(/^[「“"]|[」”"]$/g, "").toLowerCase();
      const matches = selectable.filter(rule => (!dimension || rule.dimension === dimension.code) &&
        [rule.code, rule.label, rule.label_en].some(label => label?.toLowerCase() === name));
      if (matches.length !== 1) return undefined;
      const rule = matches[0];
      const enabled = !toggle || !/^(取消|un)/i.test(toggle[1]);
      if (dimension) {
        replacedDimensions.add(dimension.code);
        for (const candidate of selectable) if (candidate.dimension === dimension.code) edited.set(candidate.id, false);
      }
      edited.set(rule.id, enabled);
      ruleUpdates.push(zh ? `${enabled ? "勾选" : "取消勾选"}${rule.label}` : `${enabled ? "selected" : "unselected"} ${rule.label_en || rule.label}`);
      continue;
    }
    const token = requestedCount[1] ?? requestedCount[2];
    count = simpleCounts[token] ?? Number(token);
    if (!Number.isInteger(count) || count < 1 || count > maxPlannedScripts) {
      return question(`How many scripts should I plan, from 1 to ${maxPlannedScripts}?`, `请确认剧本条数，范围是 1 到 ${maxPlannedScripts} 条。`);
    }
  }

  const marketIds = new Set(marketRules.map(rule => rule.id));
  const selected = draft.ruleIds.filter(id => (!market || !marketIds.has(id)) && edited.get(id) !== false);
  for (const [id, enabled] of edited) if (enabled && !selected.includes(id)) selected.push(id);
  const directionExclusions = new Set(selectable.filter(rule => replacedDimensions.has(rule.dimension) || edited.get(rule.id) === false).map(rule => rule.id));
  const directions = (count === undefined ? draft.directions : draft.directions.slice(0, count)).map((direction, index, kept) => ({
    ...direction,
    count: count === undefined ? direction.count : Math.floor(count / kept.length) + Number(index < count % kept.length),
    ruleIds: direction.ruleIds.filter(id => (!market || !marketIds.has(id)) && !directionExclusions.has(id)),
  }));
  const plan = parsePlan({ ...draft, ruleIds: market ? [...selected, market.id] : selected, directions });
  if (!plan) return undefined;

  const summary = [
    market && (zh ? `目标市场改为${market.label}` : `target market set to ${market.label_en || market.label}`),
    count !== undefined && (zh ? `剧本条数改为 ${count} 条` : `script count set to ${count}`),
    ...ruleUpdates,
  ].filter(Boolean);
  return { kind: "plan", plan, reply: zh ? `已更新：${summary.join("，")}。` : `Plan updated: ${summary.join(", ")}.` };
}
