"use client";

import { ArrowUp, FileText, Plus, Sparkles, Square, X } from "lucide-react";
import { Dialog, DropdownMenu } from "radix-ui";
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ChangeEvent, type FormEvent, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { videoExampleUrlInMessage } from "@/lib/script-lab-video-example";
import type { LocalizedText } from "@/lib/script-lab-project";
import { directVideoPlanEdit } from "@/lib/script-lab-plan-edits";
import type { ScriptLabRule } from "@/lib/script-lab-rules";
import {
  maxPlannedScripts, originalRequirementLength, parsePlan, planCount, sharedExampleReferenceId, sharedTrendReferenceId, videoChatUpload, type OriginalPlanAttachment, type VideoChatAttachment,
  type VideoChatMessage, type VideoDirection, type VideoPlan, type VideoReferenceOptions, type VideoReferenceOption,
} from "@/lib/script-lab-video-plan";
import { parseStored } from "./use-video-jobs";
import { GenerationElapsed } from "./video-job-progress";
import { readGeneratorStorage, useGeneratorStorage, writeGeneratorStorage } from "./use-generator-selection";
import buttons from "./rules.module.css";
import styles from "./internal-video-studio.module.css";

type Translate = (value: LocalizedText) => string;
type PlanningEngine = "grok" | "chatgpt";
type RuleRecommendation = { enableRuleIds: string[]; disableRuleIds: string[]; count?: number };
type PlanReview = { kind: "idle" | "ready" } | { kind: "recommendation"; recommendation: RuleRecommendation };
const idleReview: PlanReview = { kind: "idle" };
type PlanningTime = { started: string; finished?: string };
type ChatActivity = {
  controller?: AbortController;
  engine?: PlanningEngine;
  planningTime?: PlanningTime;
  stopped?: boolean;
  chatError?: string;
};

const idleActivity: ChatActivity = {};
const chatActivities = new Map<string, ChatActivity>();
const chatActivityListeners = new Set<() => void>();
function subscribeChatActivity(listener: () => void) {
  chatActivityListeners.add(listener);
  return () => { chatActivityListeners.delete(listener); };
}

type Selections = { exampleIds: string[]; trendIds: string[] };
type ArchivedChat = { id: string; at: string; messages: VideoChatMessage[]; plan: VideoPlan; jobId?: string; review?: PlanReview };
function legacyPlanReview(messages: VideoChatMessage[], jobId?: string): PlanReview {
  // Earlier conversations persisted only the transcript, so the exact suggested
  // rule changes cannot be restored. Let the user review the saved selections.
  return messages.at(-1)?.role === "assistant" && !jobId ? { kind: "ready" } : idleReview;
}

type StudioDraft = Omit<VideoPlan, "ruleIds" | "personaId"> & { personaId?: string | null; customReferences?: (keyof Selections)[] };
const noReferences: Selections = { exampleIds: [], trendIds: [] };
const defaultPersona = { id: "ellie-brooks", name: "Ellie Brooks" };

export function useInternalVideoStudio({ enabled, customer, scope, rules, ruleIds, trendId, t }: {
  enabled: boolean; customer: boolean; scope: string; rules: readonly ScriptLabRule[]; ruleIds: string[]; trendId: string | null; t: Translate;
}) {
  const visibility = customer ? "public" : "internal";
  const planEndpoint = customer ? "/script-lab/plan" : "/ai-tools/script-lab/plan";
  const optionsKey = `script-lab:${visibility}:reference-options:v5`;
  const storageKey = `script-lab:${visibility}:plan:v1:${scope}`;
  const stored = parseStored<StudioDraft>(useGeneratorStorage(storageKey));
  const draft: StudioDraft = stored ?? { directions: [], ...noReferences };
  const defaultDirection: VideoDirection = { count: 1, ruleIds: [] };
  const directions = draft.directions.length ? draft.directions : [defaultDirection];
  const [invalidCount, setInvalidCount] = useState<number>();
  const cachedOptions = parseStored<VideoReferenceOptions>(useGeneratorStorage(optionsKey));
  const options = cachedOptions;
  const initialPersona = !customer || options?.personas?.some(persona => persona.id === defaultPersona.id)
    ? defaultPersona.id : undefined;
  const personaId = (draft.personaId === undefined ? initialPersona : draft.personaId) ?? undefined;
  function selectedReferences(kind: keyof Selections, available: VideoReferenceOption[] | undefined) {
    if (draft.customReferences?.includes(kind)) {
      const ids = draft[kind].map(kind === "exampleIds" ? sharedExampleReferenceId : sharedTrendReferenceId);
      return available ? ids.filter(id => available.some(option => option.id === id)) : ids;
    }
    return available?.map(option => option.id) ?? (kind === "trendIds" && trendId ? [trendId] : []);
  }
  const exampleIds = selectedReferences("exampleIds", options?.examples);
  const trendIds = selectedReferences("trendIds", options?.trends);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const messageKey = `${storageKey}:messages`;
  const historyKey = `${storageKey}:history`;
  const messages = parseStored<VideoChatMessage[]>(useGeneratorStorage(messageKey)) ?? [];
  const history = parseStored<ArchivedChat[]>(useGeneratorStorage(historyKey)) ?? [];
  const setMessages = (next: VideoChatMessage[]) => writeGeneratorStorage(messageKey, JSON.stringify(next));
  const conversationKey = `${storageKey}:conversation-id`;
  const reviewKey = `${storageKey}:review`;
  const conversationId = useGeneratorStorage(conversationKey);
  const savedReview = parseStored<PlanReview>(useGeneratorStorage(reviewKey));
  const archivedConversation = history.find(entry => entry.id === conversationId);
  const review = savedReview ?? archivedConversation?.review ?? legacyPlanReview(messages, archivedConversation?.jobId);
  const recommendation = review.kind === "recommendation" ? review.recommendation : undefined;
  const readyToReview = review.kind === "ready";
  const setReview = (next: PlanReview) => writeGeneratorStorage(reviewKey, JSON.stringify(next));
  const deletedConversationKey = `${historyKey}:deleted-active`;

  function archiveConversation(plan = currentPlan, jobId?: string) {
    const transcript = parseStored<VideoChatMessage[]>(readGeneratorStorage(messageKey)) ?? [];
    if (!transcript.length) return;
    const at = new Date().toISOString();
    const id = readGeneratorStorage(conversationKey) || globalThis.crypto?.randomUUID?.() || at;
    if (jobId) setReview(idleReview);
    if (id === readGeneratorStorage(deletedConversationKey)) return;
    const archived = parseStored<ArchivedChat[]>(readGeneratorStorage(historyKey)) ?? [];
    const previous = archived.find(entry => entry.id === id);
    const saved = jobId ? idleReview : parseStored<PlanReview>(readGeneratorStorage(reviewKey)) ?? review;
    const entry = { id, at: previous?.at ?? at, messages: transcript,
      plan: !jobId && previous?.jobId && saved.kind === "idle" ? previous.plan : plan,
      jobId: jobId ?? previous?.jobId, review: saved };
    writeGeneratorStorage(historyKey, JSON.stringify([entry, ...archived.filter(row => row.id !== id)].slice(0, 25)));
    writeGeneratorStorage(conversationKey, id);
  }
  const getActivity = () => chatActivities.get(messageKey) ?? idleActivity;
  const activity = useSyncExternalStore(subscribeChatActivity, getActivity, () => idleActivity);
  const { engine = "grok", planningTime, stopped = false, chatError = "" } = activity;
  const thinking = Boolean(activity.controller);
  function updateActivity(patch: Partial<ChatActivity>) {
    chatActivities.set(messageKey, { ...getActivity(), ...patch });
    for (const listener of chatActivityListeners) listener();
  }
  const setRecommendation = (recommendation: RuleRecommendation) => setReview({ kind: "recommendation", recommendation });
  const setEngine = (value: PlanningEngine) => updateActivity({ engine: value });
  const setChatError = (value: string) => updateActivity({ chatError: value });
  const optionsController = useRef<AbortController | null>(null);
  const currentPlan: VideoPlan = { directions, ruleIds, exampleIds, trendIds, personaId };
  const save = (value: StudioDraft, customReferences = draft.customReferences) =>
    writeGeneratorStorage(storageKey, JSON.stringify({ directions: value.directions, exampleIds: value.exampleIds, trendIds: value.trendIds, personaId: value.personaId ?? null, customReferences }));

  function changeScriptCount(count: number) {
    if (!Number.isInteger(count) || count < 1 || count > maxPlannedScripts) return setInvalidCount(count);
    setInvalidCount(undefined);
    if (count === planCount(directions)) return;
    const next = directions.slice(0, count);
    const perDirection = Math.floor(count / next.length);
    const extra = count % next.length;
    save({ ...currentPlan, directions: next.map((direction, index) => ({
      ...direction, count: perDirection + Number(index < extra),
    })) });
  }

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    optionsController.current = controller;
    const timer = setTimeout(() => {
      void fetch(planEndpoint, { signal: controller.signal, cache: "no-store" }).then(async response => {
        if (!response.ok) throw new Error();
        const data = await response.json() as VideoReferenceOptions;
        if (!controller.signal.aborted) {
          writeGeneratorStorage(optionsKey, JSON.stringify(data));
          setFailed(false);
        }
      }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [attempt, enabled, optionsKey, planEndpoint]);

  function stopPlanning() {
    const { controller, planningTime } = getActivity();
    controller?.abort();
    updateActivity({
      controller: undefined, stopped: true,
      planningTime: planningTime && { ...planningTime, finished: new Date().toISOString() },
    });
  }

  async function talk(message: string, attachments: VideoChatAttachment[] = [], applyPlan?: (plan: VideoPlan) => void) {
    if (!enabled || getActivity().controller || (!message.trim() && !attachments.length)) return;
    const text = message.trim() || t(["Use the attached brief to draft a plan.", "请根据附件拟定生成计划。"]);
    const conversation: VideoChatMessage[] = [...messages.slice(-20), { role: "user", text, ...(attachments.length ? { attachments } : {}) }];
    setReview(idleReview);
    setMessages(conversation);
    updateActivity({ stopped: false, chatError: "", planningTime: undefined });
    if (!attachments.length && /^(?:(?:(?:请|帮我)\s*)?(?:直接\s*)?生成(?:剧本)?|(?:please )?generate(?: scripts)?)[。.!！]?$/i.test(text)) {
      setMessages([...conversation, { role: "assistant", text: t(["Review the current rules before generating.", "请确认当前规则，确认后即可生成。"]) }]);
      setReview({ kind: "ready" });
      archiveConversation();
      return;
    }
    const previous = messages.at(-1);
    const direct = attachments.length ? undefined : directVideoPlanEdit(text, currentPlan, rules, previous?.role === "assistant" ? previous.text : undefined);
    if (direct) {
      setMessages([...conversation, { role: "assistant", text: direct.reply }]);
      if (direct.kind === "plan") {
        applyPlan?.(direct.plan);
        setReview({ kind: "ready" });
        archiveConversation(direct.plan);
      }
      return;
    }
    const videoUrl = attachments.length ? undefined : videoExampleUrlInMessage(message);
    const controller = new AbortController();
    updateActivity({ controller, planningTime: videoUrl ? undefined : { started: new Date().toISOString() } });
    try {
      if (videoUrl) {
        const response = await fetch(customer ? "/script-lab/reviews" : "/ai-tools/script-lab/reviews", {
          method: "POST", signal: controller.signal, headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "submit_video_example", url: videoUrl }),
        });
        if (controller.signal.aborted) return;
        if (!response.ok) {
          setChatError(t(["Could not add the video. Check the link and try again.", "视频未能加入案例库，请检查链接后重试。"]));
          return;
        }
        setMessages([...conversation, { role: "assistant", text: t([
          "Video added to Excellent examples. AI Video will analyze it there.",
          "视频已加入优秀案例，AI Video 会在案例库里分析它。",
        ]) }]);
        return;
      }
      const proposal = parsePlan(currentPlan) ?? {
        ...currentPlan,
        directions: [defaultDirection],
      };
      const response = await fetch(planEndpoint, {
        method: "POST", signal: controller.signal, headers: { "Content-Type": "application/json", "X-Script-Lab-Keepalive": "1" },
        body: JSON.stringify({ provider: engine, messages: conversation.slice(attachments.length || conversation.some(entry => entry.attachments?.length) ? -7 : -21), plan: proposal }),
      });
      const result = await response.json() as Partial<RuleRecommendation> & {
        kind?: "plan" | "question" | "recommendation"; plan?: VideoPlan; reply?: string; error?: string;
      };
      if (controller.signal.aborted) return;
      if (!response.ok || result.error) throw new Error(result.error ?? "planner_unavailable");
      if (!result.reply) throw new Error("invalid_ai_plan");
      if (result.kind === "recommendation" && Array.isArray(result.enableRuleIds) && Array.isArray(result.disableRuleIds)) {
        setRecommendation({ enableRuleIds: result.enableRuleIds, disableRuleIds: result.disableRuleIds, count: result.count });
      } else if (result.kind === "plan" && result.plan) {
        const before = new Set([...proposal.ruleIds, ...proposal.directions.flatMap(group => group.ruleIds)]);
        const after = new Set([...result.plan.ruleIds, ...result.plan.directions.flatMap(group => group.ruleIds)]);
        const count = planCount(result.plan.directions);
        setRecommendation({
          enableRuleIds: [...after].filter(id => !before.has(id)),
          disableRuleIds: [...before].filter(id => !after.has(id)),
          ...(count !== planCount(proposal.directions) && { count }),
        });
      } else if (result.kind !== "question") throw new Error("invalid_ai_plan");
      setMessages([...conversation, { role: "assistant", text: result.reply }]);
      if (result.kind !== "question") archiveConversation(proposal);
    } catch (error) {
      if (controller.signal.aborted) return;
      const code = error instanceof Error ? error.message : "";
      if (code === "grok_plan_not_configured") {
        setChatError(t(["Grok recommendations are not configured for this site. You can choose AI Video.", "当前站点的 Grok 推荐尚未配置，你可以切换到 AI Video。"]));
      } else if (code === "invalid_ai_plan") {
        setMessages([...conversation, { role: "assistant", text: t([
          "I couldn’t match the draft to the available options. Which market, pain point and script count should I use?",
          "这次的方案没能匹配页面上的选项。你想用哪个市场、解决哪个痛点、生成几条剧本？",
        ]) }]);
      } else if (code === "persona_unavailable") {
        setChatError(t(["The selected persona is unavailable. Choose a persona and try again.", "当前人设不可用，请选择一个人设后重试。"]));
      } else {
        const explanation = code === "planner_timeout"
          ? t(["The creative planner timed out.", "创意提案超时了。"])
          : t(["The creative planner is temporarily unavailable.", "创意提案服务暂时不可用。"]);
        const question = t([
          "Would you like to adjust the market or script count first? You can say “Set market to UK” or “Generate 2 scripts”.",
          "要不要先确认市场或剧本条数？你可以回复「市场改为英国」或「生成 2 条」。",
        ]);
        setMessages([...conversation, { role: "assistant", text: `${explanation} ${question}` }]);
      }
    } finally {
      const current = getActivity();
      if (current.controller === controller) {
        updateActivity({
          controller: undefined,
          planningTime: current.planningTime && { ...current.planningTime, finished: new Date().toISOString() },
        });
      }
    }
  }

  function setReferences(kind: keyof Selections, ids: string[]) {
    save({ ...currentPlan, [kind]: ids }, [...new Set([...(draft.customReferences ?? []), kind])]);
  }

  return {
    currentPlan, options, failed, reload: () => { optionsController.current?.abort(); setAttempt(value => value + 1); },
    directions, setDirections: (next: VideoDirection[]) => save({ ...currentPlan, directions: next }),
    scriptCount: invalidCount ?? planCount(directions), validCount: invalidCount === undefined, changeScriptCount,
    setPersona: (id: string | null) => { save({ ...currentPlan, personaId: id }); },
    exampleIds, trendIds, toggleReference(kind: keyof Selections, id: string) {
      const set = new Set(currentPlan[kind]);
      if (!set.delete(id)) set.add(id);
      setReferences(kind, [...set]);
    },
    setTrendSource(source: VideoReferenceOption["source"], enabled: boolean) {
      const ids = new Set(options?.trends.filter(option => option.source === source).map(option => option.id));
      setReferences("trendIds", enabled ? [...new Set([...trendIds, ...ids])] : trendIds.filter(id => !ids.has(id)));
    },
    messages, thinking, planningTime, stopped, chatError, talk, stopPlanning, recommendation, readyToReview, engine, setEngine, history, archiveConversation,
    recordRevision(text: string, attachments: VideoChatAttachment[], title: string, jobId: string) {
      const transcript = parseStored<VideoChatMessage[]>(readGeneratorStorage(messageKey)) ?? [];
      setMessages([...transcript.slice(-19), { role: "user", text, ...(attachments.length && { attachments }) },
        { role: "assistant", text: t([ `Grok Bot is revising “${title}”.`, `已提交 Grok Bot 修改「${title}」。` ]) }]);
      archiveConversation(currentPlan, jobId);
    },
    deleteConversation(id: string) {
      const archived = parseStored<ArchivedChat[]>(readGeneratorStorage(historyKey)) ?? [];
      if (readGeneratorStorage(conversationKey) === id) writeGeneratorStorage(deletedConversationKey, id);
      writeGeneratorStorage(historyKey, JSON.stringify(archived.filter(entry => entry.id !== id)));
    },
    resolveRecommendation(accept: boolean, applyPlan: (plan: VideoPlan) => void) {
      if (!recommendation) return;
      let plan = currentPlan;
      if (accept) {
        const removed = new Set(recommendation.disableRuleIds);
        const next = { ...currentPlan,
          ruleIds: [...new Set([...currentPlan.ruleIds.filter(id => !removed.has(id)), ...recommendation.enableRuleIds])],
          directions: currentPlan.directions.map(group => ({ ...group, ruleIds: group.ruleIds.filter(id => !removed.has(id)) })),
        };
        if (recommendation.count !== undefined) {
          const count = recommendation.count;
          next.directions = next.directions.slice(0, count).map((group, index, groups) => ({
            ...group, count: Math.floor(count / groups.length) + Number(index < count % groups.length),
          }));
        }
        applyPlan(next);
        plan = next;
      }
      setReview({ kind: "ready" });
      archiveConversation(plan);
    },
    newConversation() {
      getActivity().controller?.abort();
      updateActivity({ controller: undefined, planningTime: undefined, stopped: false });
      archiveConversation();
      setMessages([]);
      setReview(idleReview);
      writeGeneratorStorage(conversationKey, "");
      save({ ...currentPlan, directions: [defaultDirection] });
      setInvalidCount(undefined);
      setChatError("");
    },
    restoreConversation(entry: ArchivedChat) {
      getActivity().controller?.abort();
      updateActivity({ controller: undefined, planningTime: undefined, stopped: false });
      archiveConversation();
      setMessages(entry.messages);
      setReview(entry.review ?? legacyPlanReview(entry.messages, entry.jobId));
      writeGeneratorStorage(conversationKey, entry.id);
      setChatError("");
      return entry.plan;
    },
    accept(plan: VideoPlan, restoreReferences = false) { save(plan, restoreReferences ? ["exampleIds", "trendIds"] : draft.customReferences); setInvalidCount(undefined); },
  };
}

type Studio = ReturnType<typeof useInternalVideoStudio>;

export function StudioDialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return <Dialog.Root open onOpenChange={open => { if (!open) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className={buttons.overlay} />
      <Dialog.Content className={`${buttons.dialog} ${wide ? styles.wideDialog : ""}`} aria-describedby={undefined}>
        <Dialog.Title>{title}</Dialog.Title>
        <Dialog.Close asChild><button type="button" className={buttons.close} aria-label="Close"><X size={19} /></button></Dialog.Close>
        {children}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

const trendSourceLabels = {
  tiktok: ["Popular videos", "热门视频"], instagram: ["Instagram", "Instagram"], google: ["Google Trends", "Google Trends"],
} satisfies Record<"tiktok" | "instagram" | "google", LocalizedText>;

export function VideoReferenceTitle({ option, t }: { option: VideoReferenceOption; t: Translate }) {
  const label = option.source === "example" ? t(["Excellent example", "优秀案例"])
    : t(trendSourceLabels[option.source]);
  return <span className={styles.referenceTitle}>
    <strong>{option.title}</strong>
    <Badge className={styles.referenceBadge} data-source={option.source}>{label}</Badge>
  </span>;
}

export function InternalVideoReferences({ studio, t, onClose }: { studio: Studio; t: Translate; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const sections = [
    { key: "exampleIds" as const, name: t(["Excellent examples", "优秀案例"]), options: studio.options?.examples },
    { key: "trendIds" as const, name: t(["Trending references", "流行趋势"]), options: studio.options?.trends },
  ];
  function optionsFor(group: typeof sections[number]) {
    const options = group.options;
    if (!options) return <p role="status" className={styles.muted}>{studio.failed
      ? t(["References unavailable.", "暂时无法读取参考素材。"]) : t(["Loading references…", "正在读取参考素材…"])}</p>;
    const matching = options.filter(option => `${option.title} ${option.detail} ${option.source === "example" ? "" : trendSourceLabels[option.source].join(" ")}`.toLowerCase().includes(query.trim().toLowerCase()));
    const missing = studio[group.key].filter(id => !options.some(option => option.id === id));
    return <div className={styles.referenceList}>
      {!matching.length && <p className={styles.muted}>{t(["No matching references.", "没有匹配的素材。"])}</p>}
      {matching.map(option => <label className={styles.referenceOption} key={option.id}>
        <input type="checkbox" checked={studio[group.key].includes(option.id)} onChange={() => studio.toggleReference(group.key, option.id)} />
        <span><VideoReferenceTitle option={option} t={t} />{option.detail && <small>{option.detail}</small>}</span>
      </label>)}
      {missing.map(id => <label className={styles.referenceOption} key={id}>
        <input type="checkbox" checked onChange={() => studio.toggleReference(group.key, id)} />
        <span>{t(["Unavailable reference", "已失效的参考素材"])}</span>
      </label>)}
    </div>;
  }

  return <StudioDialog title={t(["Choose references", "选择参考素材"])} onClose={onClose}>
    <input type="search" className={styles.referenceSearch} value={query} onChange={event => setQuery(event.target.value)}
      placeholder={t(["Search examples or trends", "搜索优秀案例或流行趋势"])} aria-label={t(["Search references", "搜索素材"])} />
    <div className={styles.referenceDialog}>
      {sections.map(group => <section key={group.key}>
        <div className={styles.referenceSectionHeading}>
          <h3>{group.name} · {studio[group.key].length}</h3>
          {group.key === "trendIds" && <div className={styles.trendSelectAll} role="group" aria-label={t(["Select trends by source", "按来源全选趋势"])}>
            {Object.entries(trendSourceLabels).map(([source, names]) => {
              const label = t(names);
              const all = group.options?.filter(option => option.source === source) ?? [];
              const count = all.filter(option => studio.trendIds.includes(option.id)).length;
              return <label key={source}>
                <input type="checkbox" checked={all.length > 0 && count === all.length} disabled={!all.length}
                  aria-label={t([`Select all ${label}`, `全选 ${label}`])}
                  ref={input => { if (input) input.indeterminate = count > 0 && count < all.length; }}
                  onChange={event => studio.setTrendSource(source as keyof typeof trendSourceLabels, event.target.checked)} />
                {label}
              </label>;
            })}
          </div>}
        </div>
        {optionsFor(group)}
      </section>)}
    </div>
    {studio.failed && <button type="button" className={styles.linkButton} onClick={studio.reload}>{t(["Retry", "重试"])}</button>}
  </StudioDialog>;
}

export function InternalVideoBatchSettings({ studio, t, hidePersona = false }: { studio: Studio; t: Translate; hidePersona?: boolean }) {
  const personas = studio.options?.personas;
  const selected = studio.currentPlan.personaId;
  return <div className={styles.batchSettings}>
    {!hidePersona && <label>
      {t(["Persona for this batch", "本批人设"])}
      <select value={selected ?? ""} disabled={studio.thinking || !personas}
        onChange={event => studio.setPersona(event.target.value || null)}>
        <option value="">{t(["No persona selected", "不指定人设"])}</option>
        {selected && !personas?.some(row => row.id === selected) && <option value={selected} disabled>
          {!personas && selected === defaultPersona.id ? defaultPersona.name : t(["Previous persona unavailable", "此前所选人设已不可用"])}
        </option>}
        {personas?.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
      </select>
    </label>}
    <label>
      {t(["Script count", "剧本条数"])}
      <input type="number" min={1} max={maxPlannedScripts} step={1} aria-invalid={!studio.validCount || undefined}
        value={Number.isFinite(studio.scriptCount) ? studio.scriptCount : ""} onChange={event => studio.changeScriptCount(event.target.valueAsNumber)} />
    </label>
    {!studio.validCount && <p className={styles.countError} role="alert">{t([
      `Enter a whole number from 1 to ${maxPlannedScripts}.`, `剧本条数须为 1 到 ${maxPlannedScripts} 之间的整数。`,
    ])}</p>}
  </div>;
}

export function VideoChatComposer({ text, setText, disabled, t, placeholder, onReferences, onSend, onStop, engineControl }: {
  text: string; setText: (text: string) => void; disabled: boolean; t: Translate; placeholder: string;
  onReferences?: () => void; onSend: (text: string, attachments: VideoChatAttachment[]) => void | Promise<boolean>; onStop?: () => void;
  engineControl?: { value: PlanningEngine; onChange: (engine: PlanningEngine) => void };
}) {
  const [attachments, setAttachments] = useState<VideoChatAttachment[]>([]);
  const [uploadError, setUploadError] = useState("");
  const [reading, setReading] = useState(false);
  const [sending, setSending] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const engineSelected = useRef(false);
  const engineName = engineControl?.value === "chatgpt" ? "AI Video" : "Grok Bot";
  const canSend = !disabled && !reading && !sending && (Boolean(text.trim()) || attachments.length > 0);

  async function attach(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (!files.length) return;
    setUploadError("");
    if (files.length + attachments.length > videoChatUpload.maxFiles ||
      files.some(file => !/\.(txt|md|csv|json)$/i.test(file.name) || file.size > videoChatUpload.maxBytes)) {
      setUploadError(t(["Attach up to 3 TXT, Markdown, CSV or JSON files, each under 16 KB.", "最多上传 3 个 TXT、Markdown、CSV 或 JSON 文件，单个不超过 16 KB。"]));
      return;
    }
    setReading(true);
    try {
      const added = await Promise.all(files.map(async file => ({
        name: file.name.slice(0, 180), content: new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer()).trim(),
      })));
      if (added.some(file => !file.content || file.content.includes("\0") || file.content.length > videoChatUpload.maxCharacters)) {
        throw new Error("invalid_attachment");
      }
      setAttachments(current => [...current, ...added]);
    } catch {
      setUploadError(t(["Use a nonempty UTF-8 file with at most 4,000 characters.", "请上传非空的 UTF-8 文本，每个文件最多 4,000 字符。"]));
    } finally {
      setReading(false);
    }
  }
  async function send(event: FormEvent) {
    event.preventDefault();
    if (!canSend) return;
    setSending(true);
    try {
      if (await onSend(text, attachments) === false) return;
      setText("");
      setAttachments([]);
      setUploadError("");
    } finally {
      setSending(false);
    }
  }
  return <>
    <form className={styles.composer} onSubmit={event => void send(event)}>
      {!!attachments.length && <ul className={styles.attachmentList} aria-label={t(["Attachments", "附件"])}>
        {attachments.map((file, index) => <li key={index}><FileText size={14} aria-hidden="true" /><span>{file.name}</span>
          <button type="button" aria-label={t([`Remove ${file.name}`, `移除 ${file.name}`])} onClick={() => setAttachments(current => current.filter((_, position) => position !== index))}><X size={14} aria-hidden="true" /></button>
        </li>)}
      </ul>}
      <textarea ref={input} rows={2} value={text} maxLength={originalRequirementLength} aria-label={t(["Message", "输入消息"])}
        placeholder={placeholder}
        onKeyDown={event => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          event.currentTarget.form?.requestSubmit();
        }}
        onChange={event => { const value = event.target.value; if (onReferences && value.endsWith("@")) { setText(value.slice(0, -1)); onReferences(); } else setText(value); }} />
      <div className={styles.composerToolbar}>
        <input ref={picker} type="file" accept={videoChatUpload.accept} multiple hidden onChange={event => void attach(event)} />
        <button type="button" className={styles.attachButton} aria-label={t(["Attach a text file", "上传文本附件"])}
          title={t(["Upload TXT, Markdown, CSV or JSON", "上传 TXT、Markdown、CSV 或 JSON"])}
          disabled={disabled || reading || attachments.length >= videoChatUpload.maxFiles}
          onClick={() => picker.current?.click()}><Plus size={20} aria-hidden="true" /></button>
        {engineControl && <DropdownMenu.Root>
        <DropdownMenu.Trigger className={styles.engineSelect} disabled={disabled}
          aria-label={`${t(["Planning engine", "规则推荐引擎"])} · ${engineName}`}>{engineName}</DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content className={styles.engineMenu} side="top" align="end" sideOffset={6}
            onCloseAutoFocus={event => {
              if (!engineSelected.current) return;
              engineSelected.current = false;
              event.preventDefault();
              input.current?.focus({ preventScroll: true });
            }}>
            <DropdownMenu.RadioGroup value={engineControl.value} onValueChange={value => engineControl.onChange(value === "chatgpt" ? "chatgpt" : "grok")}>
              {(["grok", "chatgpt"] as const).map(engine => <DropdownMenu.RadioItem key={engine} value={engine}
                onSelect={() => { engineSelected.current = true; }}>
                {engine === "grok" ? "Grok Bot" : "AI Video"}
              </DropdownMenu.RadioItem>)}
            </DropdownMenu.RadioGroup>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>}
        {onStop ? <button className={styles.sendButton} type="button" onClick={onStop}
          aria-label={t(["Stop response", "停止回复"])} title={t(["Stop response", "停止回复"])}><Square size={15} fill="currentColor" aria-hidden="true" /></button>
          : <button className={styles.sendButton} type="submit" disabled={!canSend}
            aria-label={t(["Send", "发送"])} title={t(["Send", "发送"])}><ArrowUp size={19} aria-hidden="true" /></button>}
      </div>
    </form>
    {uploadError && <p role="alert" className={buttons.error}>{uploadError}</p>}
  </>;
}

export function InternalVideoChat({ studio, t, disabled, freshConversation, onAdopt, onReview, variableLabel, context, activity, onReferences, tools, revision }: {
  studio: Studio; t: Translate; disabled: boolean; freshConversation: boolean; onAdopt: (plan: VideoPlan) => void; onReview: (plan: VideoPlan) => void;
  variableLabel: (id: string) => string;
  context: ReactNode; activity: ReactNode; tools: ReactNode; onReferences: () => void;
  revision?: { controls: ReactNode; ready: boolean; send: (text: string, attachments: VideoChatAttachment[]) => Promise<boolean> };
}) {
  const [text, setText] = useState("");
  const titleId = useId();
  const log = useRef<HTMLDivElement>(null);
  const followLatest = useRef(studio.thinking || Boolean(studio.planningTime));
  const engineName = studio.engine === "grok" ? "Grok Bot" : "AI Video";
  const labels = (ids: string[]) => ids.map(id => variableLabel(id) || id).join(" · ");
  const recommendation = studio.recommendation;
  useLayoutEffect(() => {
    if (log.current) log.current.scrollTop = followLatest.current ? log.current.scrollHeight : 0;
  }, []);
  useEffect(() => {
    if (followLatest.current && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [studio.messages, studio.thinking, studio.recommendation, studio.readyToReview, studio.chatError]);

  return <Card className={styles.chat} role="region" aria-labelledby={titleId}>
    <header className={styles.chatHeading}>
      <span className={styles.chatIcon}><Sparkles size={18} aria-hidden="true" /></span>
      <h2 id={titleId}>{engineName}</h2><div className={styles.chatTools}>{tools}</div>
    </header>
    <div className={styles.chatLog} ref={log} role="log" aria-label={t(["Planning conversation", "规则对话记录"])}
      tabIndex={0} onScroll={event => {
        const { clientHeight, scrollHeight, scrollTop } = event.currentTarget;
        followLatest.current = scrollHeight - scrollTop - clientHeight < 32;
      }}>
      <div className={styles.chatWelcome}>
        <p role={freshConversation && !studio.messages.length ? "status" : undefined}>{freshConversation && !studio.messages.length
          ? t(["New conversation started", "已开启新对话"])
          : t(["What videos would you like to make?", "你想做什么样的视频？"])}</p>
        <span>{t(["Share your audience, ideas, or target script count to draft a plan.", "告诉我目标人群、想用的创意或剧本条数。"])}</span>
      </div>
      {studio.messages.map((message, index) => <div className={styles.chatMessage} data-role={message.role} key={index}>
        <strong>{message.role === "user" ? t(["You", "你"]) : t(["Assistant", "助手"])}</strong><p>{message.text}{message.attachments?.map((file, index) => <span className={styles.chatAttachment} key={index}><FileText size={13} aria-hidden="true" />{file.name}</span>)}</p>
      </div>)}
      {(studio.thinking || studio.stopped || studio.planningTime) && <p role="status" className={styles.muted}>
        {studio.thinking
          ? t([`${engineName} is reviewing the rules…`, `${engineName} 正在推荐规则…`])
          : studio.stopped && t(["Response stopped", "已停止回复"])}
        {studio.planningTime && <GenerationElapsed {...studio.planningTime} t={t} prefix={studio.thinking || studio.stopped ? " · " : ""} />}
      </p>}
      {studio.chatError && <p role="alert" className={buttons.error}>{studio.chatError}</p>}
      {!revision && recommendation && <div className={styles.proposal}>
        <div>
          <b>{t(["Recommended changes", "建议调整"])}</b>
          <p>{t(["Enable", "勾选"])} · {labels(recommendation.enableRuleIds) || t(["None", "无"])}</p>
          <p>{t(["Disable", "取消勾选"])} · {labels(recommendation.disableRuleIds) || t(["None", "无"])}</p>
          {recommendation.count !== undefined && <p>{t([`Script count · ${recommendation.count}`, `剧本条数 · ${recommendation.count}`])}</p>}
        </div>
        <div className={styles.actions}>
          <button type="button" className={buttons.secondary} disabled={disabled} onClick={() => studio.resolveRecommendation(false, onAdopt)}>{t(["Reject", "拒绝建议"])}</button>
          <button type="button" className={buttons.primary} disabled={disabled} onClick={() => studio.resolveRecommendation(true, onAdopt)}>{t(["Confirm rules", "确认规则"])}</button>
        </div>
      </div>}
      {!revision && studio.readyToReview && <div className={styles.proposal}>
        <div>
          <b>{t([`Current rules · ${studio.scriptCount} scripts`, `当前规则 · ${studio.scriptCount} 条剧本`])}</b>
          <p>{labels([...new Set([...studio.currentPlan.ruleIds, ...studio.currentPlan.directions.flatMap(group => group.ruleIds)])]) || t(["No variables selected", "本轮未选变量"])}</p>
        </div>
        <div className={styles.actions}>
          <button type="button" className={buttons.primary} disabled={disabled || !studio.validCount} onClick={() => onReview(studio.currentPlan)}>{t(["Review, edit and generate", "确认编辑并生成"])}</button>
        </div>
      </div>}
      {activity}
    </div>
    <div className={styles.composerDock}>
    <div className={styles.contextChips}>{context}</div>
    {revision?.controls}
    <VideoChatComposer text={text} setText={setText} disabled={disabled || studio.thinking || Boolean(revision && !revision.ready)} t={t}
      engineControl={revision ? undefined : { value: studio.engine, onChange: studio.setEngine }}
      onStop={studio.thinking ? studio.stopPlanning : undefined}
      placeholder={revision ? t(["Describe what Grok Bot should change", "告诉 Grok Bot 要修改哪些细节"])
        : t(["Describe your plan changes · @ to choose references", "输入想调整的规则或计划 · @ 选择素材"])}
      onReferences={revision ? undefined : onReferences}
      onSend={(value, files) => {
        followLatest.current = true;
        if (revision) return revision.send(value, files);
        void studio.talk(value, files, onAdopt);
      }} />
    </div>
  </Card>;
}

export function ConfirmInternalVideoPlan({ plan, requirements, attachments, t, busy, error, variableLabel, onClose, onConfirm, onRequirementChange }: {
  plan: VideoPlan; requirements: readonly string[]; attachments: readonly OriginalPlanAttachment[]; t: Translate;
  busy: boolean; error?: string; variableLabel: (id: string) => string;
  onClose: () => void; onConfirm: (provider: "grok" | "chatgpt") => void;
  onRequirementChange: (index: number, text: string) => void;
}) {
  const [provider, setProvider] = useState<"grok" | "chatgpt">("grok");
  const labels = planVariableLabels(plan, variableLabel);
  const valid = requirements.every(text => text.trim() && text.length <= originalRequirementLength);
  return <StudioDialog title={t(["Confirm generation plan", "确认生成计划"])} onClose={onClose}>
    <p>{t([`${planCount(plan.directions)} scripts`, `${planCount(plan.directions)} 条剧本`])}</p>
    <div className={styles.batchSettings}>
      <label>{t(["Generate with", "生成引擎"])}
        <select value={provider} disabled={busy} onChange={event => setProvider(event.target.value === "chatgpt" ? "chatgpt" : "grok")}>
          <option value="grok">Grok Bot</option>
          <option value="chatgpt">AI Video</option>
        </select>
      </label>
    </div>
    <dl className={styles.confirmMeta}>
      <div><dt>{t(["Reference variables", "参考变量"])}</dt><dd>{labels.join(" · ") || t(["No variables selected", "本轮未选变量"])}</dd></div>
    </dl>
    {plan.directions.some(group => group.ruleIds.length) && <ul className={styles.confirmMeta}>
      {plan.directions.map((group, index) => group.ruleIds.length > 0 && <li key={index}>
        <strong>{t([`${group.count} scripts`, `${group.count} 条剧本`])}</strong>
        <p>{[...new Set(group.ruleIds.map(variableLabel).filter(Boolean))].join(" · ")}</p>
      </li>)}
    </ul>}
    {requirements.length > 0 && <details className={styles.confirmMeta}>
      <summary>{t(["Edit your instructions", "编辑你的原始要求"])}</summary>
      <div className={styles.confirmFields}>{requirements.map((text, index) => <label key={index}>
        <span>{t([`Instruction ${index + 1}`, `要求 ${index + 1}`])}</span>
        <textarea rows={3} value={text} maxLength={originalRequirementLength} disabled={busy}
          onChange={event => onRequirementChange(index, event.target.value)} />
        {attachments.filter(file => file.message_index === index).map((file, position) => <small key={position}>{file.name}</small>)}
      </label>)}</div>
    </details>}
    {error && <p role="alert" className={buttons.error}>{error}</p>}
    <div className={styles.actions}>
      <button className={buttons.secondary} type="button" disabled={busy} onClick={onClose}>{t(["Back to editing", "返回编辑"])}</button>
      <button className={buttons.primary} type="button" disabled={busy || !valid} onClick={() => onConfirm(provider)}>{busy
        ? t(["Submitting…", "正在提交…"]) : t(["Confirm and generate", "确认并生成"])}</button>
    </div>
  </StudioDialog>;
}

function planVariableLabels(plan: VideoPlan, variableLabel: (id: string) => string) {
  return [...new Set(plan.ruleIds)].map(variableLabel).filter(Boolean);
}
