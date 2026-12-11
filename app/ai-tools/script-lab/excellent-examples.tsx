"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Plus, Minus, Sparkles, X, CircleCheck, CircleAlert } from "lucide-react";
import { CustomerAccount } from "@/app/script-lab/customer-account";
import { Button } from "@/components/base/buttons/button";
import { Card } from "@/components/ui/card";
import { scriptLabSectionPath } from "@/lib/script-lab-navigation";
import { sampleScriptBatch, sampleStoryboards, type SampleScript, type SampleStoryboard } from "@/lib/script-lab-sample-batch";
import { parseStored, useVideoBatch } from "./use-video-jobs";
import { readGeneratorStorage, useGeneratorStorage, writeGeneratorStorage } from "./use-generator-selection";
import { ScriptCopy, StoryboardContent } from "./video-artifact-detail";
import { parseVideoExampleLink, tiktokShortLink, videoExampleUrlInMessage, type VideoExample } from "@/lib/script-lab-video-example";
import { VideoExampleDetail } from "./video-example-detail";
import type { LocalizedText } from "@/lib/script-lab-project";
import styles from "./workbench.module.css";
import { Dialog } from "radix-ui";
import { type ManualExample } from "@/lib/script-lab-manual-example";
import { VideoChatComposer } from "./internal-video-studio";
import type { VideoChatAttachment } from "@/lib/script-lab-video-plan";
import studioStyles from "./internal-video-studio.module.css";

type ExampleActionStatus = "added" | "removed" | "error";

function exampleStatusText(status: ExampleActionStatus, t: Translate) {
  return status === "added" ? t(["Added", "已加入"]) : status === "removed"
    ? t(["Removed", "已移除"]) : t(["Update failed. Try again.", "操作失败，请重试。"]);
}

type Translate = (text: LocalizedText) => string;
type Example = { batch_id: string; script_id: string; title: LocalizedText; video?: VideoExample | null; manual?: ManualExample | null };
type IntakeTurn = { id: string; request: string; reply?: string; cases?: Example[] };
type Recommendation = Pick<Example, "batch_id" | "script_id" | "title"> & { id: string; reason: string };
const endpoint = (customer: boolean) => customer ? "/script-lab/reviews" : "/ai-tools/script-lab/reviews";

const examplesKey = (customer: boolean) => `script-lab:excellent-examples:${customer ? "v1" : "v2"}:${endpoint(customer)}`;

export function removeCachedExamples(customer: boolean, batch: string, ids: string[]) {
  const key = examplesKey(customer);
  const entries = parseStored<Example[]>(readGeneratorStorage(key));
  if (entries) writeGeneratorStorage(key, JSON.stringify(entries.filter(example => example.batch_id !== batch || !ids.includes(example.script_id))));
}

function useExamples(customer: boolean, attempt = 0, sync = true, watchAnalysis = false) {
  const url = endpoint(customer);
  const key = examplesKey(customer);
  const snapshot = useGeneratorStorage(key);
  const examples = useMemo(() => parseStored<Example[]>(snapshot), [snapshot]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!sync) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      const initial = readGeneratorStorage(key);
      try {
        const response = await fetch(`${url}?view=examples`, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error();
        const data = await response.json() as { examples: Example[] };
        if (!controller.signal.aborted && readGeneratorStorage(key) === initial && Array.isArray(data.examples)) {
          writeGeneratorStorage(key, JSON.stringify(data.examples));
          setFailed(false);
        }
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      } finally {
        if (!controller.signal.aborted && watchAnalysis && parseStored<Example[]>(readGeneratorStorage(key))?.some(
          item => item.video?.analysisStatus === "queued" || item.video?.analysisStatus === "running",
        )) timer = setTimeout(refresh, 5000);
      }
    }
    if (!attempt && readGeneratorStorage(key)) timer = setTimeout(refresh, 200);
    else void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [attempt, key, sync, url, watchAnalysis]);
  return { examples, failed, key };
}

export function ExampleActions({ batch, ids, customer, canManage, signIn, onSavedChange, onResult, titles, t }: {
  batch: string; ids: string[]; customer: boolean; canManage: boolean; signIn: () => void;
  onSavedChange?: (ids: Set<string>) => void; onResult?: (status: ExampleActionStatus) => void; titles?: Map<string, LocalizedText>; t: Translate;
}) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<ExampleActionStatus>();
  const [attempt, setAttempt] = useState(0);

  const { examples, failed, key } = useExamples(customer, attempt, titles !== undefined);
  const saved = useMemo(() => examples && new Set(examples.filter(item => item.batch_id === batch).map(item => item.script_id)), [examples, batch]);
  useEffect(() => { if (saved) onSavedChange?.(saved); }, [saved, onSavedChange]);

  const addable = saved && titles ? ids.filter(id => !saved.has(id)) : [];
  const removable = saved ? ids.filter(id => saved.has(id)) : [];

  async function save(add: boolean, targets: string[]) {
    if (!canManage) return signIn();
    setBusy(true);
    setStatus(undefined);
    try {
      const response = await fetch(endpoint(customer), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: add ? "save_example" : "remove_example", batch_id: batch, script_ids: targets }),
      });
      if (!response.ok) throw new Error();
      const latest = parseStored<Example[]>(readGeneratorStorage(key)) ?? [];
      const next = latest.filter(item => item.batch_id !== batch || !targets.includes(item.script_id));
      if (add) targets.forEach(id => {
        const title = titles?.get(id);
        if (title) next.unshift({ batch_id: batch, script_id: id, title });
      });
      writeGeneratorStorage(key, JSON.stringify(next));
      const result = add ? "added" : "removed";
      if (onResult) onResult(result); else setStatus(result);
    } catch {
      if (onResult) onResult("error"); else setStatus("error");
    } finally {
      setBusy(false);
    }
  }
  return <div className={styles.exampleActions}>
    {!saved && !failed && <p role="status">{t(["Checking example status…", "正在核对优秀案例状态…"])}</p>}
    {!saved && failed && <Button variant="secondary" onClick={() => { setStatus(undefined); setAttempt(value => value + 1); }}>
      {t(["Retry", "重试"])}
    </Button>}
    {addable.length > 0 && <Button variant="secondary" size="small" className={`${styles.reviewAction} ${styles.exampleAction}`} data-decision="approved" leadingIcon={Plus} disabled={busy} onClick={() => void save(true, addable)}>
      {ids.length === 1 ? t(["Add to excellent examples", "加入优秀案例"])
        : addable.length === ids.length ? t(["Add all to excellent examples", "全部加入优秀案例"])
        : t([`Add ${addable.length} to excellent examples`, `加入 ${addable.length} 条到优秀案例`])}
    </Button>}
    {removable.length > 0 && <Button variant="secondary" size="small" className={`${styles.reviewAction} ${styles.exampleAction}`} data-decision="rejected" leadingIcon={Minus} disabled={busy} onClick={() => void save(false, removable)}>
      {ids.length === 1 ? t(["Remove from excellent examples", "从优秀案例移除"])
        : removable.length === ids.length ? t(["Remove all from excellent examples", "全部移除优秀案例"])
        : t([`Remove ${removable.length} from excellent examples`, `从优秀案例移除 ${removable.length} 条`])}
    </Button>}
    {status && <p role="status">{exampleStatusText(status, t)}</p>}
  </div>;
}

export function ExcellentExamples({ customer, canManage, t }: { customer: boolean; canManage: boolean; t: Translate }) {
  const [refresh, setRefresh] = useState(0);
  const [notice, setNotice] = useState<{ status: ExampleActionStatus }>();
  useEffect(() => {
    if (!notice) return;
    const timeout = setTimeout(() => setNotice(undefined), notice.status === "error" ? 5000 : 2800);
    return () => clearTimeout(timeout);
  }, [notice]);
  const { examples, failed, key } = useExamples(customer, refresh, true, true);
  const [selection, setSelection] = useState<Example>();
  const [loginPrompt, setLoginPrompt] = useState(0);
  const [intakeOpen, setIntakeOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [turns, setTurns] = useState<IntakeTurn[]>([]);
  const historyRef = useRef<HTMLDivElement>(null);
  const latestTurn = turns.at(-1);
  const updateTurn = (id: string, patch: Partial<IntakeTurn>) =>
    setTurns(current => current.map(turn => turn.id === id ? { ...turn, ...patch } : turn));
  const [recommendations, setRecommendations] = useState<Recommendation[]>([]);
  const [checked, setChecked] = useState(new Set<string>());
  const [submitting, setSubmitting] = useState(false);
  useEffect(() => {
    if (intakeOpen && historyRef.current) historyRef.current.scrollTop = historyRef.current.scrollHeight;
  }, [intakeOpen, turns, submitting]);
  const taskController = useRef<AbortController | null>(null);
  useEffect(() => () => taskController.current?.abort(), []);
  const [submitError, setSubmitError] = useState("");
  const selected = examples?.find(item =>
    item.batch_id === selection?.batch_id && item.script_id === selection?.script_id) ?? examples?.[0];
  const batchId = selected?.batch_id;
  const { batch: loaded, failed: unavailable } = useVideoBatch(customer,
    batchId && batchId !== sampleScriptBatch.id && !selected?.video && !selected?.manual ? batchId : null);

  const demo = batchId === sampleScriptBatch.id;
  const script: SampleScript | undefined = (demo ? sampleScriptBatch.scripts : loaded?.scripts)
    ?.find(item => item.id === selected?.script_id);
  const board: SampleStoryboard | undefined = script && (demo ? sampleStoryboards.get(script.id)
    : loaded?.storyboards?.find(item => item.script_id === script.id)?.storyboard);

  async function submitVideo(url: string, turnId?: string) {
    if (!canManage || submitting) return;
    setSubmitError("");
    const invalidLink = t(["Enter a YouTube, TikTok, TikTok Top Ads, or Instagram video link.", "请输入 YouTube、TikTok、TikTok Top Ads 或 Instagram 的视频链接。"]);
    if (!parseVideoExampleLink(url) && !tiktokShortLink(url)) {
      setSubmitError(invalidLink);
      return;
    }
    setSubmitting(true);
    const controller = new AbortController();
    taskController.current = controller;
    try {
      const response = await fetch(endpoint(customer), {
        method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", signal: controller.signal,
        body: JSON.stringify({ action: "submit_video_example", url }),
      });
      if (response.status === 400) {
        setSubmitError(invalidLink);
        return;
      }
      const { example, error } = await response.json() as { example: Example; error?: string };
      if (!response.ok) throw new Error(error);
      cacheExample(example);
      if (turnId) updateTurn(turnId, { cases: [example] });
    } catch {
      if (!controller.signal.aborted) setSubmitError(t(["Could not process the video. Try again.", "没能处理视频，请重试。"]));
    } finally {
      if (!controller.signal.aborted) setSubmitting(false);
    }
  }

  function cacheExample(example: Example) {
    const current = parseStored<Example[]>(readGeneratorStorage(key)) ?? [];
    writeGeneratorStorage(key, JSON.stringify([example, ...current.filter(item =>
      item.batch_id !== example.batch_id || item.script_id !== example.script_id)]));
    setSelection(example);
    setRefresh(value => value + 1);
  }

  async function perform(action: string, payload: object) {
    if (submitting) return;
    setSubmitting(true);
    setSubmitError("");
    const controller = new AbortController();
    taskController.current = controller;
    try {
      const response = await fetch(endpoint(customer), {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
        body: JSON.stringify({ action, ...payload }),
      });
      if (!response.ok) throw new Error();
      return await response.json();
    } catch {
      if (!controller.signal.aborted) setSubmitError(t(["Could not complete the request. Try again.", "操作未完成，请重试。"]));
    } finally {
      if (!controller.signal.aborted) setSubmitting(false);
    }
  }

  async function send(text: string, files: VideoChatAttachment[]) {
    const request = files.length ? `${text.trim() || t(["Add the attached case to Excellent examples.", "请把附件里的案例加入优秀案例。"])}

以下是附件中的案例：
${files.map(file => `[${file.name}]
${file.content}`).join("\n\n")}` : text.trim();
    if (!request || submitting) return;
    const turnId = crypto.randomUUID();
    setTurns(current => [...current, { id: turnId, request }]);
    setRecommendations([]);
    setChecked(new Set());
    const textCase = /(?:下面|以下|如下|below|following)[^\n:：]{0,35}(?:案例|剧本|case|script)[^\n:：]{0,28}[:：]/i.test(request);
    const url = textCase || files.length ? undefined : videoExampleUrlInMessage(request);
    if (url) {
      setMessage("");
      await submitVideo(url, turnId);
      return;
    }
    const result = await perform("recommend_examples", { message: request });
    if (!result) return;
    setMessage("");
    if (result.example) {
      cacheExample(result.example);
      updateTurn(turnId, { cases: [result.example] });
      return;
    }
    setRecommendations(result.recommendations);
    updateTurn(turnId, { reply: result.recommendations.length
      ? t(["Choose the scripts you want to save.", "选中想保留的剧本，再确认添加。"])
      : t(["No matching candidates found.", "暂未找到匹配的剧本候选。"]) });
  }

  async function confirm() {
    const entries = recommendations.filter(item => checked.has(item.id)).map(({ batch_id, script_id }) => ({ batch_id, script_id }));
    if (!entries.length || !await perform("confirm_recommended_examples", { entries })) return;
    setRefresh(value => value + 1);
    setRecommendations([]);
    setChecked(new Set());
    if (latestTurn) updateTurn(latestTurn.id, { reply: undefined, cases: recommendations.filter(item => checked.has(item.id)) });
  }

  const manualFields = [
    ["hook", "Opening hook", "开头 Hook"], ["body", "Script", "剧本正文"],
    ["cta", "Closing CTA", "结尾 CTA"], ["storyboard", "Storyboard", "分镜"], ["notes", "Notes", "备注"],
  ] as const;

  return <section className={styles.candidateScriptGroup} aria-label={t(["Excellent examples", "优秀案例"])}>
    {notice && <div className={studioStyles.exampleNotice} role={notice.status === "error" ? "alert" : "status"} data-status={notice.status}>
      {notice.status === "error" ? <CircleAlert size={17} aria-hidden="true" /> : <CircleCheck size={17} aria-hidden="true" />}
      {exampleStatusText(notice.status, t)}
    </div>}
    {customer && !canManage && <div className={studioStyles.exampleTools}>
      <Button variant="primary" leadingIcon={Sparkles} onClick={() => setLoginPrompt(value => value + 1)}>
        {t(["AI Smart Intake", "AI 智能录入"])}
      </Button>
    </div>}
    {canManage && <Dialog.Root open={intakeOpen} onOpenChange={open => {
      if (submitting && !open) return;
      if (open) setSubmitError("");
      setIntakeOpen(open);
    }}>
      <div className={studioStyles.exampleTools}>
        <Dialog.Trigger asChild>
          <Button variant="primary" leadingIcon={Sparkles}>{t(["AI Smart Intake", "AI 智能录入"])}</Button>
        </Dialog.Trigger>
      </div>
      <Dialog.Portal>
        <Dialog.Overlay className={studioStyles.intakeOverlay} />
        <Dialog.Content className={studioStyles.intakeDrawer} aria-describedby={undefined}>
          <header className={studioStyles.intakeHeader}>
            <span className={studioStyles.chatIcon}><Sparkles size={17} aria-hidden="true" /></span>
            <Dialog.Title>{t(["AI Smart Intake", "AI 智能录入"])}</Dialog.Title>
            <Dialog.Close asChild>
              <Button variant="ghost" size="small" iconOnly leadingIcon={X} disabled={submitting}
                aria-label={t(["Close AI intake", "关闭 AI 智能录入"])} />
            </Dialog.Close>
          </header>
          <div ref={historyRef} className={studioStyles.intakeBody} role="log" aria-label={t(["AI Video conversation", "AI Video 对话记录"])}>
            {!turns.length && <div className={studioStyles.chatMessage} data-role="assistant">
              <strong>AI Video</strong><p>{t(["Paste a video link or a case, or ask me to recommend a script.", "粘贴视频链接或案例正文，也可以让我推荐剧本。"])}</p>
            </div>}
            {turns.map(turn => <div className={studioStyles.intakeTurn} key={turn.id}>
              <div className={studioStyles.chatMessage} data-role="user">
                <strong>{t(["You", "你"])}</strong><p>{turn.request}</p>
              </div>
              {turn.reply && <div className={studioStyles.chatMessage} data-role="assistant"><strong>AI Video</strong><p>{turn.reply}</p></div>}
              {turn.cases?.map(item => {
                const current = examples?.find(example => example.batch_id === item.batch_id && example.script_id === item.script_id);
                const example = current ?? item;
                const status = example.video?.analysisStatus;
                const waiting = status === "queued" || status === "running";
                const complete = !example.video || Boolean(example.video.analysis) || status === "completed";
                return <div className={studioStyles.chatMessage} data-role="assistant" key={`${item.batch_id}:${item.script_id}`}>
                  <strong>AI Video</strong>
                  <div className={studioStyles.intakeReply}>
                    <b>{t(example.title)}</b>
                    <span role="status">{status === "queued" ? t(["Queued for analysis", "已排队，等待分析"])
                      : status === "running" ? t(["Analyzing the video", "正在分析视频"])
                      : status === "failed" ? t(["Video analysis failed", "视频分析失败"])
                      : complete ? t(["Case ready", "案例已就绪"]) : t(["Waiting for analysis status", "等待分析状态"])}</span>
                    {waiting && <progress aria-label={t(["Video analysis progress", "视频分析进度"])} />}
                    {complete && current && !waiting && status !== "failed" && <Button variant="secondary" size="small" onClick={() => {
                      setSelection(current);
                      setIntakeOpen(false);
                      requestAnimationFrame(() => document.getElementById("excellent-example-detail")?.scrollIntoView({ block: "nearest" }));
                    }}>{t(["View case", "查看案例"])}</Button>}
                  </div>
                </div>;
              })}
            </div>)}
            {submitting && latestTurn && <div className={studioStyles.chatMessage} data-role="assistant">
              <strong>AI Video</strong><p role="status">{t(["Working on your request…", "正在处理你的请求…"])}</p>
            </div>}
            {recommendations.length > 0 && <fieldset className={studioStyles.exampleForm}>
              <legend>{t(["Recommended candidates", "推荐剧本"])}</legend>
              {recommendations.map(item => <label className={studioStyles.referenceOption} key={item.id}>
                <input type="checkbox" checked={checked.has(item.id)} disabled={submitting} onChange={event => {
                  const next = new Set(checked);
                  if (event.target.checked) next.add(item.id); else next.delete(item.id);
                  setChecked(next);
                }} />
                <span><strong>{t(item.title)}</strong><small>{item.reason}</small></span>
              </label>)}
              <Button disabled={!checked.size || submitting} onClick={() => void confirm()}>{t(["Confirm and add", "确认添加"])}</Button>
            </fieldset>}
            {submitError && <div className={studioStyles.chatMessage} data-role="assistant"><strong>AI Video</strong><p role="alert">{submitError}</p></div>}
          </div>
          <div className={studioStyles.intakeComposer}>
            <VideoChatComposer text={message} setText={setMessage} disabled={submitting} t={t}
              placeholder={t(["Ask for recommendations, paste a video link, or paste a case", "让 AI 推荐剧本，或粘贴视频链接、案例正文"])}
              onSend={(text, files) => void send(text, files)} />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>}
    {!selected ? <Card className={styles.panel}>
      <p role="status">{failed ? t(["Could not load examples.", "无法读取优秀案例。"])
        : examples ? t(["No excellent examples yet.", "暂无优秀案例。"]) : t(["Loading examples…", "正在读取优秀案例…"])}</p>
    </Card> : <>
    <div className={styles.scriptNames} role="group" aria-label={t(["Example scripts", "案例剧本"])}>
      {examples?.map(item => <button key={`${item.batch_id}:${item.script_id}`} type="button"
        aria-pressed={item.batch_id === selected.batch_id && item.script_id === selected.script_id}
        aria-controls="excellent-example-detail" onClick={() => setSelection(item)}>
        <strong>{t(item.title)}</strong>
      </button>)}
    </div>
    <Card id="excellent-example-detail" className={`${styles.panel} ${styles.candidateTabPanel}`}>
      <div className={styles.scriptDetailHeader}>
        <h2>{t(selected.title)}</h2>
        <ExampleActions batch={selected.batch_id} ids={[selected.script_id]} customer={customer}
          canManage={canManage} signIn={() => setLoginPrompt(value => value + 1)}
          onResult={status => setNotice({ status })} t={t} />
      </div>
      {selected.manual ? <div className={styles.storyboardSections}>
        {manualFields.filter(([name]) => selected.manual?.[name]).map(([name, en, zh]) => <section key={name}>
          <h3>{t([en, zh])}</h3><p className={studioStyles.manualCopy}>{selected.manual?.[name]}</p>
        </section>)}
      </div> : selected.video ? <VideoExampleDetail video={selected.video} internal t={t}
        onRetry={canManage ? url => void submitVideo(url) : undefined} submitting={submitting} /> : script ? <div className={styles.storyboardSections}>
        <section><h3>{t(["Combination elements", "组合元素"])}</h3>
          <p>{script.combination.map(value => t(value.label)).join(" × ")}</p>
        </section>
        <section><h3>{t(["Opening hook", "开头 Hook"])}</h3><ScriptCopy copy={script.copy.hook} language={script.language} t={t} /></section>
        <section><h3>{t(["Script text", "剧本正文"])}</h3><ScriptCopy copy={script.copy.body} language={script.language} t={t} /></section>
        <section><h3>{t(["Closing CTA", "结尾 CTA"])}</h3><ScriptCopy copy={script.copy.cta} language={script.language} t={t} /></section>
        {board && <StoryboardContent storyboard={board} t={t} />}
      </div> : <p role="status">{unavailable || loaded || demo
        ? t(["This example is unavailable.", "无法读取这个案例。"]) : t(["Loading example…", "正在读取案例…"])}</p>}
    </Card>
    </>}
    {customer && loginPrompt > 0 && <div hidden>
      <CustomerAccount key={loginPrompt} email={null} autoOpen returnTo={scriptLabSectionPath("examples", true)} />
    </div>}
  </section>;
}

export function SelectionToggle({ checked, ids, onChange, t }: {
  checked: Set<string>; ids: string[]; onChange: (next: Set<string>) => void; t: Translate;
}) {
  const all = ids.length > 0 && ids.every(id => checked.has(id));
  return <label className={styles.briefChoice}>
    <input type="checkbox" checked={all} ref={input => { if (input) input.indeterminate = !all && checked.size > 0; }}
      onChange={event => onChange(new Set(event.target.checked ? ids : []))} />
    {t(["Select all", "全选"])}
  </label>;
}
