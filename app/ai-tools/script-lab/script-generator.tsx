"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { Check, ChevronDown, ChevronRight, Pencil, Plus, Trash2, X } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { CustomerAccount } from "@/app/script-lab/customer-account";
import { Card } from "@/components/ui/card";
import type { LocalizedText } from "@/lib/script-lab-project";
import { ruleCanBeSelected, ruleLayers, ruleStatuses, type RuleDimension, type RuleLayer, type RuleStatus, type ScriptLabRule } from "@/lib/script-lab-rules";
import { CascadeConnections, type CascadeSegment } from "./cascade-connections";
import { DimensionEditor } from "./dimension-editor";
import { newVariable, RuleEditor, type RuleEditorInput } from "./rule-editor";
import { scriptLabSectionPath } from "@/lib/script-lab-navigation";
import type { VideoJob } from "@/lib/script-lab-video-jobs";
import { videoExampleUrlInMessage } from "@/lib/script-lab-video-example";
import { GenerationElapsed, VideoJobProgress } from "./video-job-progress";
import { useVideoBatch, useVideoHistory, useVideoJobs, videoEndpoint } from "./use-video-jobs";
import { useGeneratorSelection, useGeneratorStorage, writeGeneratorStorage } from "./use-generator-selection";
import { ConfirmInternalVideoPlan, InternalVideoBatchSettings, InternalVideoChat, InternalVideoReferences, VideoReferenceTitle, StudioDialog, useInternalVideoStudio } from "./internal-video-studio";
import { originalRequirementsLimit, parsePlan, type OriginalPlanAttachment, type VideoChatAttachment, type VideoPlan } from "@/lib/script-lab-video-plan";
import studioStyles from "./internal-video-studio.module.css";
import { useScriptLabRules } from "./use-script-lab-rules";
import { grokErrorMessage, grokGenerating, useGrokJob } from "./use-grok-job";
import rulesStyles from "./rules.module.css";
import styles from "./script-generator.module.css";

const referenceVariableConnections: CascadeSegment[] = [
  { from: '[data-connection="layer"][aria-pressed="true"]', to: '[data-connection="dimensions"]', toOffset: 44 },
  { from: '[data-connection="dimension"][aria-pressed="true"]', to: '[data-connection="picker"]', toOffset: 44 },
];

const historyStatuses: Record<VideoJob["status"], LocalizedText> = {
  queued: ["Queued", "排队中"], running: ["Generating", "生成中"], completed: ["Completed", "已完成"],
  failed: ["Failed", "生成失败"], cancelled: ["Cancelled", "已取消"],
};

type Translate = (pair: LocalizedText) => string;

export function ScriptGenerator({ customer, canManage, selectionScope, pending = false, t }: {
  customer: boolean;
  canManage: boolean;
  selectionScope: string;
  pending?: boolean;
  t: Translate;
}) {
  const trendId = useSearchParams().get("trend");
  const endpoint = customer ? "/script-lab/rules" : "/ai-tools/script-lab/rules";
  const library = useScriptLabRules(endpoint, { enabled: !pending, cacheScope: customer ? selectionScope : `internal-v2:${selectionScope}` });
  const details = library.rules;
  const detailsReady = details !== null;
  const canEdit = !pending && detailsReady;

  const [chatVersion, setChatVersion] = useState(0);
  const [loginPrompt, setLoginPrompt] = useState(0);
  const [editor, setEditor] = useState<RuleEditorInput | "dimension" | null>(null);
  const [notice, setNotice] = useState("");
  const [preparing, setPreparing] = useState(false);
  const [submitted, setSubmitted] = useState<VideoJob>();
  const jobKey = `emw3:script-lab:biceek:latest-video:${customer ? "public" : "internal-v2"}:${selectionScope}`;
  const latestJobId = useGeneratorStorage(jobKey);
  const grokKey = `${jobKey}:grok`;
  const pendingGrok = useGeneratorStorage(grokKey);
  const grokTimerKey = `${grokKey}:started`;
  const grokTimer = useGeneratorStorage(grokTimerKey);
  const grokId = pendingGrok && pendingGrok === latestJobId ? pendingGrok : null;
  const grokStarted = grokId && grokTimer?.startsWith(`${grokId}:`) ? grokTimer.slice(grokId.length + 1) : undefined;
  const grokOutcome = useGrokJob(grokId, customer);
  const jobs = useVideoJobs(customer, !pending, canManage ? selectionScope : undefined, latestJobId || undefined, true);
  const stopEndpoint = canManage ? videoEndpoint(customer) : undefined;
  const job = jobs.find(item => item.id === latestJobId) ?? (submitted?.id === latestJobId ? submitted : undefined)
    ?? (latestJobId === null ? jobs.filter(item => item.mode === "script" && item.is_mine)
      .sort((a, b) => Date.parse(b.submitted_at) - Date.parse(a.submitted_at))[0] : undefined);
  const inProgress = grokId ? !grokOutcome && (!job || job.status === "running")
    : job?.status === "queued" || job?.status === "running";
  const queue = jobs.filter(item => (item.status === "queued" || item.status === "running") && item.id !== job?.id)
    .sort((a, b) => a.queue_position - b.queue_position);
  const resultUrl = job?.status === "completed" && job.first_script_id
    ? `${scriptLabSectionPath("candidates", customer)}?${new URLSearchParams({ batch: job.batch_id, script: job.first_script_id })}`
    : undefined;
  const [revisionBatchId, setRevisionBatchId] = useState<string>();
  const [revisionScriptId, setRevisionScriptId] = useState<string>();
  const [revisionError, setRevisionError] = useState("");
  const revisionRequest = useRef<{ fingerprint: string; id: string } | undefined>(undefined);
  const revisionMode = Boolean(revisionBatchId && resultUrl && job?.batch_id === revisionBatchId);
  const { batch: revisionBatch, failed: revisionBatchFailed } = useVideoBatch(customer, revisionMode ? revisionBatchId ?? null : null,
    canManage ? selectionScope : undefined);
  const revisionScript = revisionBatch?.scripts.find(script => script.id === revisionScriptId) ?? revisionBatch?.scripts[0];
  const [statusError, setStatusError] = useState("");
  const [savingStatuses, setSavingStatuses] = useState<ReadonlySet<string>>(new Set());

  function openEditor(next: RuleEditorInput | "dimension") {
    if (!canManage) {
      setLoginPrompt(count => count + 1);
      return;
    }
    setNotice("");
    setEditor(next);
  }
  const cascadeRef = useRef<HTMLDivElement>(null);
  const [contextOpen, setContextOpen] = useState(true);
  const [contextDialog, setContextDialog] = useState<"settings" | "rules" | "references" | "history">();
  const batchHistory = useVideoHistory(customer, canManage ? selectionScope : undefined, contextDialog === "history");
  const formatHistoryTime = (value: string) => new Date(value).toLocaleString(t(["en", "zh"]), {
    timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  const [layer, setLayer] = useState<RuleLayer>("strategy");
  const [mobileStep, setMobileStep] = useState<"layers" | "dimensions" | "variables">("layers");
  const [dimension, setDimension] = useState<RuleDimension>("MKT");
  const [search, setSearch] = useState("");
  const index = library.rules ?? [];
  const dimensions = library.dimensions;
  const countReady = library.rules !== null && !pending;
  const [selected, setSelected] = useGeneratorSelection(selectionScope, new Set(
    index.filter(rule => ruleCanBeSelected(rule) && (rule.dimension === "MKT" ? rule.code === "EN" : rule.default_selected)).map(rule => rule.id),
  ));
  const groups = dimensions.map(dimension => ({
    ...dimension,
    rules: index.filter(rule => rule.dimension === dimension.code),
  }));
  const currentGroups = groups.filter(group => group.layer === layer);
  const currentLayer = ruleLayers.find(item => item.id === layer)!;
  const activeDimension = currentGroups.find(group => group.code === dimension);
  const selectedRules = (details ?? []).filter(rule => selected.has(rule.id) && ruleCanBeSelected(rule));
  const studio = useInternalVideoStudio({
    enabled: !pending, customer, scope: selectionScope, t, trendId,
    rules: index.filter(rule => dimensions.some(dimension => dimension.code === rule.dimension && dimension.layer !== "constraints")),
    ruleIds: selectedRules.map(rule => rule.id),
  });
  const [confirmation, setConfirmation] = useState<{ plan: VideoPlan; id: string; requirements: string[]; attachments: OriginalPlanAttachment[] }>();
  const [planError, setPlanError] = useState("");
  const variableLabel = (id: string) => {
    const rule = index.find(item => item.id === id);
    return rule && dimensions.find(item => item.code === rule.dimension)?.layer !== "constraints" ? rule.label : "";
  };
  function adoptPlan(plan: VideoPlan, restoreReferences = false) {
    const constraintIds = new Set(groups.filter(group => group.layer === "constraints").flatMap(group => group.rules.map(rule => rule.id)));
    setSelected(previous => new Set([...plan.ruleIds, ...[...previous].filter(id => constraintIds.has(id))]));
    studio.accept(plan, restoreReferences);
  }
  function reviewPlan(plan: VideoPlan) {
    const valid = parsePlan(plan);
    if (!valid || !canEdit || preparing || inProgress) return;
    if (customer && !canManage) { setLoginPrompt(count => count + 1); return; }
    setPlanError("");
    const originalMessages = studio.messages
      .filter(message => message.role === "user" && (message.attachments?.length || !videoExampleUrlInMessage(message.text)))
      .slice(-originalRequirementsLimit);
    const requirements = originalMessages.map(message => message.text);
    const attachments = originalMessages.flatMap((message, message_index) =>
      (message.attachments ?? []).map(attachment => ({ ...attachment, message_index })));
    setConfirmation({
      plan: valid,
      id: crypto.randomUUID(), requirements, attachments,
    });
  }

  const query = search.trim().toLowerCase();
  const label = (rule: ScriptLabRule) => t(["en", "zh"]) === "en" && rule.label_en ? rule.label_en : rule.label;
  const count = (items: typeof index) => items.filter(rule => selected.has(rule.id) && ruleCanBeSelected(rule)).length;
  const fraction = (items: typeof index) => countReady ? `${count(items)}/${items.length}` : "—";
  const visibleGroups = currentGroups.filter(group => group.code === dimension).map(group => ({
    ...group,
    visible: (details ?? []).filter(rule => rule.dimension === group.code && [rule.code, rule.label, rule.label_en, rule.notes].some(value => value.toLowerCase().includes(query))),
  })).filter(group => group.visible.length > 0);
  function toggle(items: typeof index, checked: boolean) {
    if (!checked) {
      const removed = new Set(items.map(rule => rule.id));
      const directions = studio.directions.map(direction => ({ ...direction, ruleIds: direction.ruleIds.filter(id => !removed.has(id)) }));
      studio.setDirections(directions);
    }
    setSelected(current => {
      const next = new Set(current);
      for (const rule of items.filter(ruleCanBeSelected)) {
        if (checked) next.add(rule.id);
        else next.delete(rule.id);
      }
      return next;
    });
  }

  function applySavedVariable(rule: ScriptLabRule, created = false) {
    library.applyRuleChange({ rule });
    if (!ruleCanBeSelected(rule)) setSelected(current => new Set([...current].filter(id => id !== rule.id)));
    else if (created && rule.default_selected) toggle([rule], true);
  }

  async function changeStatus(rule: ScriptLabRule, status: RuleStatus) {
    if (rule.status === status || savingStatuses.has(rule.id)) return;
    if (!canManage) {
      setLoginPrompt(count => count + 1);
      return;
    }

    setSavingStatuses(current => new Set(current).add(rule.id));
    setStatusError("");
    setNotice("");
    try {
      const response = await fetch(endpoint, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...rule, status }),
      });
      if (!response.ok) {
        if (response.status === 409) library.reload();
        setStatusError(response.status === 409
          ? t(["This variable changed. The list is refreshing. Please try again.", "这条变量已被更新，列表正在刷新，请重试。"])
          : response.status === 403
            ? t(["Sign in again to change the variable status.", "请重新登录后更改变量状态。"])
            : t(["Could not change the variable status.", "无法更改变量状态。"]));
        return;
      }
      const { rule: saved } = await response.json() as { rule: ScriptLabRule };
      applySavedVariable(saved);
      setNotice(t(["Status updated.", "状态已更新。"]));
    } catch {
      setStatusError(t(["Could not change the variable status.", "无法更改变量状态。"]));
    } finally {
      setSavingStatuses(current => new Set([...current].filter(id => id !== rule.id)));
    }
  }

  async function prepareParameters(provider: "grok" | "chatgpt") {
    if (preparing || inProgress || !confirmation) return;
    if (!canManage) {
      setLoginPrompt(count => count + 1);
      return;
    }
    setPreparing(true);
    setPlanError("");
    const started = new Date().toISOString();
    try {
      const response = await fetch(videoEndpoint(customer), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "confirm_plan", plan: confirmation.plan, request_id: confirmation.id, provider,
          original_requirements: confirmation.requirements, original_attachments: confirmation.attachments,
        }),
      });
      const result = await response.json() as { error?: string; job?: VideoJob; jobId?: string; excluded_count?: number };
      if (response.ok && (result.job || result.jobId)) {
        studio.archiveConversation(confirmation.plan, result.job?.id ?? result.jobId);
        adoptPlan(confirmation.plan);
        setConfirmation(undefined);
        setSubmitted(result.job);
        writeGeneratorStorage(grokTimerKey, result.jobId ? `${result.jobId}:${started}` : "");
        writeGeneratorStorage(grokKey, result.jobId ?? "");
        writeGeneratorStorage(jobKey, result.job?.id ?? result.jobId!);
      } else {
        if (result.error === "selection_changed") library.reload();
        setPlanError(result.error ?? "unavailable");
        if (result.error === "grok_dispatch_failed") setConfirmation({ ...confirmation, id: crypto.randomUUID() });
      }
    } catch {
      setPlanError("unavailable");
    } finally {
      setPreparing(false);
    }
  }

  async function sendRevision(text: string, attachments: VideoChatAttachment[]) {
    if (!revisionBatch || !revisionScript || preparing || inProgress) return false;
    const note = text.trim() || t(["Revise this script using the attached instructions.", "请按附件里的要求修改这条剧本。"]);
    const input = { action: "revise_script", batch_id: revisionBatch.batch_id, script_id: revisionScript.id,
      script_revision: revisionScript.revision, note, attachments };
    const fingerprint = JSON.stringify(input);
    const requestId = revisionRequest.current?.fingerprint === fingerprint ? revisionRequest.current.id : crypto.randomUUID();
    revisionRequest.current = { fingerprint, id: requestId };
    setPreparing(true);
    setRevisionError("");
    const started = new Date().toISOString();
    try {
      const response = await fetch(videoEndpoint(customer), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...input, request_id: requestId }),
      });
      const result = await response.json() as { jobId?: string; error?: string };
      if (!response.ok || !result.jobId) throw new Error(result.error ?? "unavailable");
      studio.recordRevision(note, attachments, t(revisionScript.pain), result.jobId);
      writeGeneratorStorage(grokTimerKey, `${result.jobId}:${started}`);
      writeGeneratorStorage(grokKey, result.jobId);
      writeGeneratorStorage(jobKey, result.jobId);
      revisionRequest.current = undefined;
      setRevisionBatchId(undefined);
      return true;
    } catch (error) {
      const code = error instanceof Error ? error.message : "unavailable";
      if (code === "grok_dispatch_failed") revisionRequest.current = undefined;
      setRevisionError(code);
      return false;
    } finally {
      setPreparing(false);
    }
  }

  const preparationMessages: Record<string, LocalizedText> = {
    grok_not_configured: ["Grok Bot is not configured.", "Grok Bot 尚未配置。"],
    grok_dispatch_failed: ["Grok Bot did not accept the request. Try again.", "Grok Bot 未接收请求，请重试。"],
    persona_unavailable: ["The selected persona is unavailable. Choose another persona and retry.", "所选人设已不可用，请重新选择。"],
    persona_webhook_not_configured: ["The selected persona has no Grok Bot webhook configured.", "所选人设尚未绑定 Grok Bot Webhook。"],
    pain_matching: ["No combination matches the selected pain-point rules. Check the selling points, evidence, hooks and scenes.", "没有组合符合选中的痛点规则，请核对主卖点、证据、Hook 和场景。"],
    selection_changed: ["The rules have changed. Review your selections and try again.", "规则已更新，请核对勾选后重试。"],
    too_many_combinations: ["Reduce the number of combinations and try again.", "组合数超过单次准备上限，请减少勾选后重试。"],
    reference_unavailable: ["A selected reference is no longer available. Update your selection and try again.", "部分参考素材已失效，请更新选择后重试。"],
    trend_unavailable: ["This reference is no longer available. Return to trends to choose another.", "该创意参考已过期，请回到流行趋势重新选择。"],
  };

  function bulkControl(items: typeof index, name: string) {
    const available = items.filter(ruleCanBeSelected);
    const checked = available.length > 0 && count(available) === available.length;
    const mixed = !checked && count(available) > 0;
    return <label className={styles.bulk}>
      <input type="checkbox" aria-label={name} checked={checked} disabled={!canEdit || !available.length}
        ref={input => { if (input) input.indeterminate = mixed; }}
        onChange={event => toggle(available, event.target.checked)} />
      {t(["Select all", "全选"])}
    </label>;
  }

  function openLayer(next: RuleLayer) {
    setLayer(next);
    setDimension(dimensions.find(item => item.layer === next)!.code);
    setSearch("");
    setMobileStep("dimensions");
  }

  const variablePanels = <>
    <CascadeConnections container={cascadeRef} selection={`${layer}/${dimension}`}
      segments={referenceVariableConnections} />
    {mobileStep !== "layers" && <nav className={styles.mobilePath} aria-label={t(["Current location", "当前位置"])}>
      <ol>
        <li>
          <button type="button" onClick={() => { setSearch(""); setMobileStep("layers"); }}>{t(["Rule layers", "规则层"])}</button>
        </li>
        <li>
          <ChevronRight size={14} aria-hidden="true" />
          {mobileStep === "dimensions"
            ? <span aria-current="step">{t(currentLayer.title)}</span>
            : <button type="button" onClick={() => { setSearch(""); setMobileStep("dimensions"); }}>{t(currentLayer.title)}</button>}
        </li>
        {mobileStep === "variables" && activeDimension && <li>
          <ChevronRight size={14} aria-hidden="true" />
          <span aria-current="step">{t(activeDimension.label)}</span>
        </li>}
      </ol>
    </nav>}
    <Card className={`${styles.panel} ${styles.layers}`}>
      <h2>{t(["Rule layers", "规则层"])}</h2>
      <div className={styles.choices} role="group" aria-label={t(["Rule layers", "规则层"])}>
        {ruleLayers.map(item => {
          const entries = groups.filter(group => group.layer === item.id).flatMap(group => group.rules);
          return <button key={item.id} type="button" data-connection="layer" aria-pressed={layer === item.id} onClick={() => openLayer(item.id)}>
            <span>{t(item.title)}</span>
            <span className={styles.choiceDetail}><span className={styles.muted}>{fraction(entries)}</span><ChevronRight size={15} aria-hidden="true" /></span>
          </button>;
        })}
      </div>
    </Card>
    <Card className={`${styles.panel} ${styles.dimensions}`} data-connection="dimensions">
      <div className={styles.panelHeading}>
        <h2>{t(currentLayer.title)}{t([" Dimensions", "维度"])}</h2>
        {bulkControl(currentGroups.flatMap(group => group.rules), t(["Select all dimensions", "全选维度"]))}
      </div>
      <div className={styles.choices} role="group" aria-label={t(["Dimensions", "选择维度"])}>
        {currentGroups.map(group => (
          <button type="button" key={group.code} data-connection="dimension" aria-pressed={dimension === group.code}
            onClick={() => { setSearch(""); setDimension(group.code); setMobileStep("variables"); }}>
            <span>{t(group.label)}</span>
            <span className={styles.choiceDetail}><span className={styles.muted}>{fraction(group.rules)}</span><ChevronRight size={15} aria-hidden="true" /></span>
          </button>
        ))}
      </div>
      <button type="button" className={rulesStyles.secondary} disabled={!canEdit} onClick={() => openEditor("dimension")}>
        <Plus size={15} aria-hidden="true" />{t(["Add dimension", "新增维度"])}
      </button>
    </Card>
    <Card className={`${styles.panel} ${styles.picker}`} data-connection="picker">
      <div className={styles.panelHeading}>
        {activeDimension && <h2>{t(activeDimension.label)}{t([" variables", "变量"])}</h2>}
        {bulkControl(visibleGroups.flatMap(group => group.visible), t(["Select all visible variables", "全选当前显示的变量"]))}
      </div>
      <div className={rulesStyles.filters}>
        <input type="search" disabled={!canEdit} value={search}
          aria-label={t(["Search variables", "搜索变量"])}
          placeholder={t(["Search by code, name or note", "搜索编码、名称或备注"])}
          onChange={event => setSearch(event.target.value)} />
      </div>
      {!detailsReady && (library.loadError ? <div className={rulesStyles.toolbar}>
        <p role="alert">{t(["Could not load the variable library.", "变量库加载失败。"])}</p>
        <button type="button" className={rulesStyles.secondary} onClick={library.reload}>{t(["Retry", "重试"])}</button>
      </div> : <p role="status" className={styles.muted}>{t(["Loading variables…", "正在读取变量…"])}</p>)}
      {detailsReady && visibleGroups.length === 0 && <p role="status" className={styles.muted}>{query
        ? t(["No matching variables.", "没有匹配的变量。"])
        : t(["This dimension has no variables yet.", "这个维度还没有变量。"])}</p>}
      {visibleGroups.map(group => (
        <fieldset key={group.code} className={styles.group}>
          <legend>{t(group.label)} <span className={styles.muted}>{fraction(group.rules)}</span></legend>
          <div className={styles.variables}>
            {group.visible.map(rule => {
              const status = ruleStatuses.find(item => item.id === rule.status)!;
              return <div key={rule.id} className={styles.variable}>
                <label className={styles.variableBody}>
                  <input type="checkbox" checked={selected.has(rule.id) && ruleCanBeSelected(rule)} disabled={!ruleCanBeSelected(rule)}
                    onChange={event => toggle([rule], event.target.checked)} />
                  <span className={styles.variableText}>
                    <span className={styles.variableTitle}>
                      <code>{rule.code}</code><strong>{label(rule)}</strong>
                    </span>
                    {rule.notes && <span className={styles.muted}>{rule.notes}</span>}
                  </span>
                </label>
                <div className={styles.variableActions}>
                  <DropdownMenu.Root modal={false}>
                    <DropdownMenu.Trigger className={styles.statusTrigger} data-status={rule.status}
                      disabled={savingStatuses.has(rule.id)}
                      aria-label={t([`Status for ${rule.code}: ${t(status.label)}`, `${rule.code} 的状态：${t(status.label)}`])}>
                      {t(status.label)}<ChevronDown size={13} aria-hidden="true" />
                    </DropdownMenu.Trigger>
                    <DropdownMenu.Portal>
                      <DropdownMenu.Content className={styles.statusMenu} align="end" sideOffset={5} collisionPadding={8}>
                        <DropdownMenu.RadioGroup value={rule.status} onValueChange={value => {
                          const next = ruleStatuses.find(item => item.id === value);
                          if (next) void changeStatus(rule, next.id);
                        }}>
                          {ruleStatuses.map(option => (
                            <DropdownMenu.RadioItem className={styles.statusOption} key={option.id} value={option.id}>
                              <span className={styles.statusLabel} data-status={option.id}>{t(option.label)}</span>
                              <DropdownMenu.ItemIndicator><Check size={15} aria-hidden="true" /></DropdownMenu.ItemIndicator>
                            </DropdownMenu.RadioItem>
                          ))}
                        </DropdownMenu.RadioGroup>
                      </DropdownMenu.Content>
                    </DropdownMenu.Portal>
                  </DropdownMenu.Root>
                  <button type="button" className={`${rulesStyles.secondary} ${styles.editVariable}`}
                    disabled={savingStatuses.has(rule.id)}
                    aria-label={t([`Edit variable ${rule.code}`, `编辑变量 ${rule.code}`])}
                    onClick={() => openEditor({ input: rule, id: rule.id, revision: rule.revision })}>
                    <Pencil size={14} aria-hidden="true" />
                  </button>
                </div>
              </div>;
            })}
          </div>
        </fieldset>
      ))}
      <button type="button" className={rulesStyles.secondary} disabled={!canEdit} onClick={() => openEditor(newVariable(dimension))}>
        <Plus size={15} aria-hidden="true" />{t(["Add variable", "新增变量"])}
      </button>
      {statusError && <p role="alert" className={rulesStyles.error}>{statusError}</p>}
      <p className="sr-only" role="status">{notice}</p>
    </Card>
  </>;

  const jobActivity = job && <div aria-live="polite"><VideoJobProgress key={job.id} job={job} stopEndpoint={stopEndpoint} t={t} /></div>;
  const preview = <>
      {resultUrl && <div className={styles.actions}>
        <Link className={rulesStyles.primary} href={resultUrl}>{t(["View generated scripts", "查看已生成剧本"])}</Link>
        {canManage && job?.is_mine && !revisionMode && <button type="button" className={rulesStyles.secondary}
          disabled={studio.thinking || preparing} onClick={() => {
            setRevisionScriptId(job.first_script_id ?? undefined);
            setRevisionError("");
            setRevisionBatchId(job.batch_id);
          }}>{t(["Revise script with Grok Bot", "让 Grok Bot 修改剧本"])}</button>}
        <button type="button" className={rulesStyles.secondary} disabled={preparing} onClick={() => {
          setRevisionBatchId(undefined);
          writeGeneratorStorage(jobKey, "");
        }}>
          {t(["Start another batch", "开启新批次"])}
        </button>
      </div>}
      {grokId && !job && !grokOutcome && <p role="status">
        {t(grokGenerating)}{grokStarted && <GenerationElapsed started={grokStarted} t={t} />}
      </p>}
      {grokOutcome?.issue && <p role="alert" className={rulesStyles.error}>{grokErrorMessage(grokOutcome.issue, t) ?? t(["Could not read the task. Try again.", "暂时无法读取任务，请重试。"])}</p>}
      {grokOutcome?.job?.status === "failed" && grokOutcome.job.error !== "cancelled" && <p role="alert" className={rulesStyles.error}>
        {grokErrorMessage(grokOutcome.job.error ?? "grok_failed", t) ?? grokOutcome.job.error}
      </p>}
      {!resultUrl && jobActivity}
      {!!queue.length && <section className={styles.stack} aria-label={t(["Generation queue", "生成队列"])}>
        <h3>{t(["Generation queue", "生成队列"])}</h3>
        {queue.map(item => <div key={item.id}>
          <p>{item.requested_name} · {t(item.combination)}</p>
          <VideoJobProgress job={item} stopEndpoint={stopEndpoint} t={t} />
        </div>)}
      </section>}
  </>;

  return <>
      <div className={studioStyles.workspace} data-context-open={contextOpen}>
        <InternalVideoChat key={chatVersion} freshConversation={chatVersion > 0} studio={studio} t={t} disabled={!canEdit || preparing || inProgress || (customer && !canManage)}
          variableLabel={variableLabel} onAdopt={plan => {
            adoptPlan(plan);
            if (resultUrl) writeGeneratorStorage(jobKey, "");
          }} onReview={reviewPlan} onReferences={() => setContextDialog("references")}
          activity={<div className={studioStyles.activity}>{preview}{resultUrl && jobActivity}</div>}
          revision={revisionMode ? { ready: Boolean(revisionScript), send: sendRevision, controls: <>
            <div className={studioStyles.contextChips}>
              {revisionBatch?.scripts.length ? <select aria-label={t(["Script to revise", "要修改的剧本"])}
                value={revisionScript?.id ?? ""} disabled={preparing} onChange={event => setRevisionScriptId(event.target.value)}>
                {revisionBatch.scripts.map(script => <option key={script.id} value={script.id}>{t(script.pain)}</option>)}
              </select> : <span role="status">{revisionBatchFailed ? t(["Could not load the scripts.", "无法加载原剧本。"])
                : t(["Loading scripts…", "正在加载剧本…"])}</span>}
              <button type="button" disabled={preparing} onClick={() => setRevisionBatchId(undefined)}>
                {t(["Back to rule planning", "返回规则推荐"])}
              </button>
            </div>
            {revisionError && <p className={rulesStyles.error} role="alert">{t(preparationMessages[revisionError] ??
              (revisionError === "version_changed" ? ["This script changed. Reload the page before revising it.", "原剧本已变更，请刷新后再修改。"]
                : ["Could not submit the revision. Try again.", "无法提交修改，请重试。"]))}</p>}
          </> } : undefined}
          tools={<>
            <button type="button" onClick={() => setContextDialog("history")}>{t(["History", "历史记录"])}</button>
            <button type="button" disabled={preparing} onClick={() => {
              studio.newConversation();
              setConfirmation(undefined);
              setPlanError("");
              if (!inProgress) writeGeneratorStorage(jobKey, "");
              setChatVersion(version => version + 1);
            }}><Plus size={15} />{t(["New chat", "新建对话"])}</button>
            <button type="button" aria-expanded={contextOpen} onClick={() => setContextOpen(open => !open)}>{t(["Context", "上下文"])}</button>
          </>}
          context={<>
            {customer && !canManage && <button type="button" onClick={() => setLoginPrompt(count => count + 1)}>{t(["Sign in to use AI Video", "登录后使用 AI Video"])}</button>}
            <button type="button" onClick={() => setContextDialog("settings")}>{studio.options?.personas?.find(row => row.id === studio.currentPlan.personaId)?.name ?? (studio.currentPlan.personaId === "ellie-brooks" ? "Ellie Brooks" : t(["Persona", "人设"]))}</button>
            <button type="button" onClick={() => setContextDialog("rules")}>{selectedRules.filter(rule => rule.dimension === "MKT").map(label).join(" / ") || t(["Market", "市场"])}</button>
            <button type="button" onClick={() => setContextDialog("settings")}>{t([`${studio.scriptCount} scripts`, `${studio.scriptCount} 条剧本`])}</button>
            <button type="button" onClick={() => setContextDialog("rules")}>{t([`Rules · ${selectedRules.length}`, `规则 · ${selectedRules.length}`])}</button>
            <button type="button" onClick={() => setContextDialog("references")}>{t([`References · ${studio.exampleIds.length + studio.trendIds.length}`, `参考素材 · ${studio.exampleIds.length + studio.trendIds.length}`])}</button>
          </>} />
        {contextOpen && <aside className={studioStyles.planColumn} aria-label={t(["Active context", "当前上下文"])}>
          <Card className={studioStyles.contextPanel}>
            <h2>{t(["Active context", "当前上下文"])}</h2>
            <div className={`${studioStyles.contextSettings} ${studioStyles.contextPanelScroll}`}>
              <InternalVideoBatchSettings studio={studio} t={t} />
              <dl className={studioStyles.contextSummary}>
                <div><dt>{t(["Market", "市场"])}</dt><dd>{selectedRules.filter(rule => rule.dimension === "MKT").map(label).join(" / ") || "—"}</dd></div>
                {ruleLayers.map(item => {
                  const total = count(groups.filter(group => group.layer === item.id).flatMap(group => group.rules));
                  return total ? <div key={item.id}><dt>{t(item.title)}</dt><dd>{total}</dd></div> : null;
                })}
              </dl>
            </div>
            <button type="button" className={studioStyles.linkButton} onClick={() => setContextDialog("rules")}>{t(["Configure rules", "配置完整规则"])}</button>
          </Card>
          <Card className={studioStyles.contextPanel}>
            <h2>{t(["Selected references", "已选参考素材"])}</h2>
            <div className={`${studioStyles.selectedReferenceList} ${studioStyles.contextPanelScroll}`}>
            {(["exampleIds", "trendIds"] as const).flatMap(kind => studio[kind].map(id => {
              const option = (kind === "exampleIds" ? studio.options?.examples : studio.options?.trends)?.find(item => item.id === id);
              return <div className={studioStyles.selectedReference} key={`${kind}:${id}`}>
                {option ? <VideoReferenceTitle option={option} t={t} /> : <span>{t(["Unavailable reference", "暂不可用的素材"])}</span>}
                <button type="button" aria-label={t(["Remove reference", "移除素材"])} onClick={() => studio.toggleReference(kind, id)}><X size={15} /></button>
              </div>;
            }))}
            </div>
            <button type="button" className={studioStyles.linkButton} onClick={() => setContextDialog("references")}><Plus size={15} />{t(["Search references", "搜索并添加素材"])}</button>
          </Card>
        </aside>}
      </div>
      {contextDialog === "rules" && <StudioDialog wide title={t(["Configure rules", "配置完整规则"])} onClose={() => setContextDialog(undefined)}>
        <div className={studioStyles.referenceVariables}>
          <div ref={cascadeRef} className={`${styles.cascade} ${styles.referenceCascade}`} data-mobile-step={mobileStep}>{variablePanels}</div>
        </div>
      </StudioDialog>}
      {contextDialog === "settings" && <StudioDialog title={t(["Batch settings", "人设与剧本条数"])} onClose={() => setContextDialog(undefined)}>
        <InternalVideoBatchSettings studio={studio} t={t} />
      </StudioDialog>}
      {contextDialog === "references" && <InternalVideoReferences studio={studio} t={t} onClose={() => setContextDialog(undefined)} />}
      {contextDialog === "history" && <StudioDialog title={t(["History", "历史记录"])} onClose={() => setContextDialog(undefined)}>
        <section aria-label={t(["Conversations", "对话历史"])}>
          <h3>{t(["Conversations", "对话历史"])}</h3>
          {!studio.history.some(entry => entry.messages.length) && <p>{t(["No archived conversations in this browser.", "此浏览器暂无已归档的对话。"])}</p>}
          <ul className={studioStyles.historyList}>{studio.history.filter(entry => entry.messages.length).map(entry => <li key={entry.id} className={studioStyles.historyConversation}>
            <button type="button" disabled={studio.thinking || preparing || inProgress} onClick={() => {
              adoptPlan(studio.restoreConversation(entry), true);
              setRevisionBatchId(undefined);
              writeGeneratorStorage(jobKey, entry.jobId ?? "");
              setChatVersion(version => version + 1);
              setContextDialog(undefined);
            }}><strong>{entry.messages[0]?.text || t(["Script batch", "剧本批次"])}</strong>
              <time dateTime={entry.at}>{formatHistoryTime(entry.at)}</time></button>
            <button type="button" className={studioStyles.deleteConversation}
              aria-label={t([`Delete conversation from ${formatHistoryTime(entry.at)}`, `删除 ${formatHistoryTime(entry.at)} 的对话`])}
              title={t(["Delete conversation", "删除对话"])}
              onClick={() => studio.deleteConversation(entry.id)}><Trash2 size={14} aria-hidden="true" /></button>
          </li>)}</ul>
        </section>
        {canManage && <section className={studioStyles.batchHistory} aria-label={t(["Generated batches", "生成批次"])}>
          <h3>{t(["Generated batches", "生成批次"])}</h3>
          {!batchHistory.entries && <p role="status">{batchHistory.failed
            ? t(["Could not load generated batches.", "暂时无法读取生成批次。"])
            : t(["Loading generated batches…", "正在读取生成批次…"])}</p>}
          {batchHistory.entries?.length === 0 && <p>{t(["No generation batches yet.", "这个账号暂无生成批次。"])}</p>}
          <ul className={studioStyles.historyList}>{batchHistory.entries?.map(entry => <li key={entry.id}>
            {entry.status === "completed" && entry.generated_count > 0
              ? <Link href={`${scriptLabSectionPath("candidates", customer)}?${new URLSearchParams({
                batch: entry.batch_id, ...(entry.first_script_id ? { script: entry.first_script_id } : {}),
              })}`} onNavigate={() => setContextDialog(undefined)}>
                <strong>{t([`View ${entry.generated_count} generated scripts`, `查看已生成的 ${entry.generated_count} 条剧本`])}</strong>
                <time dateTime={entry.submitted_at}>{formatHistoryTime(entry.submitted_at)}</time>
              </Link>
              : <div className={studioStyles.historyBatchStatus}>
                <strong>{t(historyStatuses[entry.status] ?? ["Unknown status", "状态未知"])}</strong>
                <time dateTime={entry.submitted_at}>{formatHistoryTime(entry.submitted_at)}</time>
              </div>}
          </li>)}</ul>
        </section>}
      </StudioDialog>}
    {!canManage && loginPrompt > 0 && <div hidden>
      <CustomerAccount key={loginPrompt} email={null} autoOpen returnTo="/script-lab/generator" />
    </div>}
    {editor === "dimension" && <DimensionEditor endpoint={endpoint} layer={layer} t={t}
      onClose={() => setEditor(null)} onSaved={saved => {
        library.setDimensions(current => [...current, saved]);
        setDimension(saved.code);
        setSearch("");
        setMobileStep("variables");
        setNotice(t(["Dimension saved.", "维度已保存。"]));
        setEditor(null);
      }} />}
    {editor && editor !== "dimension" && <RuleEditor initialEditor={editor} endpoint={endpoint}
      dimensions={library.dimensions} t={t} variableLabels onClose={() => setEditor(null)}
      onSaved={(result, method) => {
        if (result.rule) applySavedVariable(result.rule, method === "POST");
        if (method === "DELETE" && result.id) {
          library.applyRuleChange(result);
          setSelected(current => new Set([...current].filter(id => id !== result.id)));
        }
        setSearch("");
        setNotice(method === "DELETE" ? t(["Variable deleted.", "变量已删除。"]) : t(["Variable saved.", "变量已保存。"]));
        setEditor(null);
      }} />}
    {confirmation && <ConfirmInternalVideoPlan plan={confirmation.plan} requirements={confirmation.requirements} attachments={confirmation.attachments} t={t} busy={preparing}
        error={planError ? t(preparationMessages[planError] ?? ["Could not submit generation. Try again.", "无法提交生成，请重试。"]) : undefined}
        variableLabel={variableLabel} onClose={() => { if (!preparing) setConfirmation(undefined); }}
        onRequirementChange={(index, text) => setConfirmation(current => current && {
          ...current, requirements: current.requirements.map((requirement, position) => index === position ? text : requirement),
        })}
        onConfirm={provider => void prepareParameters(provider)} />}
  </>;
}
