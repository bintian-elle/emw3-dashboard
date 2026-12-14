"use client";

import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Check, ChevronDown, Copy, Download, ImagePlus, Pencil, Plus, Sparkles, Trash2, X } from "lucide-react";
import { Tabs } from "radix-ui";
import { CustomerAccount } from "@/app/script-lab/customer-account";
import { Button } from "@/components/base/buttons/button";
import { Card } from "@/components/ui/card";
import { isGeneratedPersona, isPersonaProfile, isStructuredPersona, maxPersonaSettingRows, personaSettingGroups, personaShootFields, personaStoryFields, personaUpload,
  type PersonaProfile, type PersonaRecord, type PersonaSettingGroup, type PersonaSettingRow, type PersonaSettings, type PersonaShootField, type PersonaStoryField, type StructuredPersona } from "@/lib/script-lab-persona";
import type { LocalizedText } from "@/lib/script-lab-project";
import type { SiteLanguage } from "@/lib/site-language";
import { readGeneratorStorage, useGeneratorStorage, writeGeneratorStorage } from "./use-generator-selection";
import { PersonaWebhookForm } from "./persona-webhook-form";
import { parseStored } from "./use-video-jobs";
import styles from "./persona-generator.module.css";
import workbenchStyles from "./workbench.module.css";

type Reference = { id: string; file: File; preview: string };
type Translate = (value: LocalizedText) => string;
type PersonaEdit = Pick<StructuredPersona, "character" | "settings" | "shoot"> & { json: string };
const createPersonaTab = "create-persona";

function readPersonas(snapshot: string | null) {
  const items = parseStored<unknown>(snapshot);
  if (!Array.isArray(items)) return [];
  return items.filter((item): item is PersonaRecord =>
    item && typeof item.id === "string" && isPersonaProfile(item.profile));
}

const storyLabels: Record<PersonaStoryField, LocalizedText> = {
  backstory: ["Backstory", "背景故事"],
  role: ["Role", "角色设定"],
  mission: ["Mission", "任务设定"],
  motivation: ["Motivation", "动机"],
  personality: ["Personality", "性格"],
  conflict: ["Conflict", "内在冲突"],
  voice: ["Speaking style", "说话方式"],
};
const shootLabels: Record<PersonaShootField, LocalizedText> = {
  wardrobe: ["Wardrobe", "穿着"],
  setting: ["Setting", "场景"],
  lighting: ["Lighting", "光线"],
  camera: ["Camera", "机位与构图"],
};

const groupLabels: Record<PersonaSettingGroup, { heading: LocalizedText; dimension: LocalizedText; description: LocalizedText }> = {
  motivation: { heading: ["Motivation and personality", "动机与性格"], dimension: ["Dimension", "维度"], description: ["Character setting", "人物设定"] },
  production: { heading: ["Appearance, voice and performance", "视觉、声音与表演"], dimension: ["Dimension", "维度"], description: ["Production setting", "制作设定"] },
  localization: { heading: ["Original and local market versions", "人物母版与市场变版"], dimension: ["Adaptation dimension", "变版维度"], description: ["Production reference", "制作参考"] },
};

function settingsFor(profile: PersonaProfile, t: Translate): PersonaSettings {
  if ("settings" in profile) return profile.settings;
  const { character, shoot } = profile;
  return {
    subtitle: character.role,
    introduction: character.backstory,
    motivation: personaStoryFields.filter(field => field !== "role" && field !== "backstory" && field !== "voice")
      .map(id => ({ id, label: t(storyLabels[id]), value: character[id] })),
    production: [{ id: "voice", label: t(storyLabels.voice), value: character.voice },
      ...personaShootFields.map(id => ({ id, label: t(shootLabels[id]), value: shoot[id] }))],
    localizationIntro: "",
    localization: [],
  };
}

function SettingTable({ group, rows, update, disabled, t }: {
  group: PersonaSettingGroup;
  rows: PersonaSettingRow[];
  update?: (rows: PersonaSettingRow[]) => void;
  disabled: boolean;
  t: Translate;
}) {
  const { heading, dimension, description } = groupLabels[group];
  const setRow = (id: string, value: Partial<PersonaSettingRow>) => update?.(rows.map(row => row.id === id ? { ...row, ...value } : row));
  return <>
    <table className={styles.settingTable} aria-label={t(heading)}>
      <thead><tr><th scope="col">{t(dimension)}</th><th scope="col">{t(description)}</th></tr></thead>
      <tbody>
        {rows.map((row, index) => <tr key={row.id}>
          <th scope="row">{update ? <input className={styles.field} required maxLength={100} value={row.label}
            aria-label={`${t(dimension)} ${index + 1}`} disabled={disabled}
            onChange={event => setRow(row.id, { label: event.target.value })} /> : row.label}</th>
          <td>{update ? <div className={styles.editRow}>
            <textarea className={styles.field} required maxLength={1600} rows={3} value={row.value}
              aria-label={`${t(description)} ${index + 1}`} disabled={disabled}
              onChange={event => setRow(row.id, { value: event.target.value })} />
            <Button size="small" iconOnly variant="ghost" className={styles.removeSetting} leadingIcon={Trash2} disabled={disabled}
              aria-label={t([`Remove setting ${row.label || index + 1}`, `删除设定 ${row.label || index + 1}`])}
              onClick={() => update(rows.filter(item => item.id !== row.id))} />
          </div> : row.value}</td>
        </tr>)}
        {!rows.length && <tr><td colSpan={2} className={styles.muted}>{t(["No settings yet", "暂无设定"])}</td></tr>}
      </tbody>
    </table>
    {update && <Button size="small" variant="secondary" className={styles.add} leadingIcon={Plus}
      disabled={disabled || rows.length >= maxPersonaSettingRows}
      onClick={() => update([...rows, { id: crypto.randomUUID(), label: "", value: "" }])}>{t(["Add setting", "新增设定"])}</Button>}
  </>;
}

const messages: Record<string, LocalizedText> = {
  background_required: ["Enter a character background or add a reference image.", "请填写人物背景或添加参考图。"],
  invalid_images: ["Choose up to 6 JPG, PNG, or WebP images.", "请选择最多 6 张 JPG、PNG 或 WebP 图片。"],
  images_too_large: ["Use images up to 8 MB each and 24 MB in total.", "单张图片最多 8 MB，总大小最多 24 MB。"],
  no_person: ["Add a reference image with a visible person and try again.", "请添加至少一张能看清人物的参考图。"],
  busy: ["AI Video is already processing your request.", "AI Video 正在处理你已提交的请求。"],
  forbidden: ["Sign in to the company Dashboard to generate a persona.", "请登录公司 Dashboard 后生成人设。"],
  invalid_prompt: ["AI Video returned an incomplete persona. Try again.", "AI Video 返回的人设不完整，请重试。"],
  worker_unavailable: ["AI Video is temporarily unavailable. Try again.", "暂时无法连接 AI Video，请重试。"],
  profile_changed: ["Someone saved a newer revision. Refresh the page before saving again.", "团队已保存较新的版本。请刷新页面后再保存。"],
  invalid_profile: ["Check the character name and complete or remove any empty setting rows.", "请检查角色姓名，并填写或删除空白的设定行。"],
  save_unavailable: ["Could not save this persona. Try again.", "暂时无法保存人设，请重试。"],
};

export function PersonaGenerator({ t, language, selectionScope, customer, canManage, canConfigureWebhook }: {
  customer: boolean; canManage: boolean; canConfigureWebhook?: boolean;
  t: Translate;
  language: SiteLanguage;
  selectionScope: string;
}) {
  const [loginPrompt, setLoginPrompt] = useState(0);
  const personaEndpoint = customer ? "/script-lab/persona" : "/ai-tools/script-lab/persona";
  const fieldId = useId();
  const picker = useRef<HTMLInputElement>(null);
  const jsonBox = useRef<HTMLTextAreaElement>(null);
  const jsonDetails = useRef<HTMLDetailsElement>(null);
  const previews = useRef(new Set<string>());
  const controller = useRef<AbortController | null>(null);
  const [refs, setRefs] = useState<Reference[]>([]);
  const [anchor, setAnchor] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const storageKey = `script-lab:internal:personas:v1:${customer ? "public:" : ""}${selectionScope}`;
  const teamStorageKey = `${storageKey}:team`;
  const snapshot = useGeneratorStorage(storageKey);
  const teamSnapshot = useGeneratorStorage(teamStorageKey);
  const local = useMemo(() => readPersonas(snapshot), [snapshot]);
  const cachedTeam = useMemo(() => readPersonas(teamSnapshot), [teamSnapshot]);
  const team = cachedTeam;
  const records = [...team, ...local.filter(({ id }) => !id.startsWith("example-") && !team.some(row => row.id === id))];
  const [selectedId, setSelectedId] = useState<string>();
  const selected = records.find(item => item.id === selectedId) ?? records[0];
  const activeTab = selectedId === createPersonaTab ? createPersonaTab : selected?.id ?? createPersonaTab;
  const result = selected?.profile;
  const settings = result ? settingsFor(result, t) : null;
  const [edit, setEdit] = useState<PersonaEdit>();
  const [editIssue, setEditIssue] = useState<LocalizedText>();
  const [running, setRunning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmation, setConfirmation] = useState<{ id: string; message: LocalizedText; retryNotification?: boolean }>();
  const [issue, setIssue] = useState("");
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "manual">("idle");

  useEffect(() => {
    const controller = new AbortController();
    const initial = readGeneratorStorage(teamStorageKey);
    const etagKey = `${teamStorageKey}:etag`;
    const etag = initial ? readGeneratorStorage(etagKey) : null;
    const timer = setTimeout(() => {
      void fetch(personaEndpoint, {
        signal: controller.signal, cache: "no-store",
        headers: etag ? { "If-None-Match": etag } : undefined,
      }).then(async response => {
        if (!response.ok) return;
        const { examples } = await response.json();
        if (!controller.signal.aborted && readGeneratorStorage(teamStorageKey) === initial && Array.isArray(examples)) {
          writeGeneratorStorage(teamStorageKey, JSON.stringify(examples));
          writeGeneratorStorage(etagKey, response.headers.get("ETag") ?? "");
        }
      }).catch(() => undefined);
    }, initial ? 200 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [personaEndpoint, teamStorageKey]);

  useEffect(() => {
    const urls = previews.current;
    return () => {
      controller.current?.abort();
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);

  function choose(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!files.length) return;
    setIssue("");
    if (refs.length + files.length > personaUpload.maxImages ||
      files.some(file => !file.size || !personaUpload.types.includes(file.type))) {
      setIssue("invalid_images");
      return;
    }
    if (files.some(file => file.size > personaUpload.maxImageBytes) ||
      [...refs.map(item => item.file), ...files].reduce((bytes, file) => bytes + file.size, 0) > personaUpload.maxTotalBytes) {
      setIssue("images_too_large");
      return;
    }
    const added = files.map(file => {
      const preview = URL.createObjectURL(file);
      previews.current.add(preview);
      return { id: crypto.randomUUID(), file, preview };
    });
    setRefs([...refs, ...added]);
  }

  function remove(ref: Reference) {
    URL.revokeObjectURL(ref.preview);
    previews.current.delete(ref.preview);
    setRefs(refs.filter(item => item.id !== ref.id));
    if (anchor === ref.id) setAnchor(null);
    setIssue("");
  }

  function storeProfile(record: PersonaRecord) {
    const current = readPersonas(readGeneratorStorage(storageKey));
    const updated = current.some(item => item.id === record.id)
      ? current.map(item => item.id === record.id ? record : item)
      : [record, ...current];
    writeGeneratorStorage(storageKey, JSON.stringify(updated));
    setSelectedId(record.id);
  }

  async function confirmGeneratedPersona() {
    if (!selected || saving) return;
    if (!canManage) { setLoginPrompt(value => value + 1); return; }
    const { id, profile } = selected;
    const draft = { ...profile, settings: settingsFor(profile, t) };
    if (!isStructuredPersona(draft)) return;
    setSaving(true);
    setConfirmation(undefined);
    try {
      const response = await fetch(personaEndpoint, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, profile: draft }),
      });
      const { record, notification, error } = await response.json();
      if (!response.ok || !record) throw new Error(error || "save_unavailable");
      if (notification !== "failed" && notification !== "pending") {
        const latest = readPersonas(readGeneratorStorage(teamStorageKey));
        writeGeneratorStorage(teamStorageKey, JSON.stringify([record, ...latest.filter(row => row.id !== id)]));
        writeGeneratorStorage(`${teamStorageKey}:etag`, "");
        const drafts = readPersonas(readGeneratorStorage(storageKey));
        writeGeneratorStorage(storageKey, JSON.stringify(drafts.filter(row => row.id !== id)));
      }
      const message: LocalizedText = notification === "sent" ? ["Persona saved and Slack notified.", "人设已保存，Slack 已通知。"]
        : notification === "disabled" ? ["Persona saved. Slack delivery is disabled in the local preview.", "人设已保存。本地预览未发送 Slack 通知。"]
        : notification === "pending" ? ["Persona saved. Slack delivery is in progress.", "人设已保存，Slack 通知正在发送。"]
        : ["Persona saved. Slack notification failed. You can retry.", "人设已保存，Slack 通知发送失败，可以重试。"];
      setConfirmation({ id, message, retryNotification: notification === "failed" || notification === "pending" });
    } catch (error) {
      setConfirmation({ id, message: error instanceof Error && messages[error.message] || messages.save_unavailable });
    } finally {
      setSaving(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage) { setLoginPrompt(value => value + 1); return; }
    if (running || edit || (!refs.length && !notes.trim())) return;
    setRunning(true);
    setIssue("");
    setCopyStatus("idle");
    const request = new AbortController();
    controller.current = request;
    const form = new FormData();
    for (const item of refs) form.append("images", item.file);
    const index = refs.findIndex(item => item.id === anchor);
    if (index >= 0) form.set("anchor", String(index));
    form.set("notes", notes.trim());
    form.set("language", language);
    try {
      const response = await fetch(personaEndpoint, {
        method: "POST", body: form, signal: request.signal, cache: "no-store",
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "worker_unavailable");
      const profile = payload.result;
      if (isGeneratedPersona(profile)) {
        storeProfile({ id: crypto.randomUUID(), profile });
      }
      else setIssue("invalid_prompt");
    } catch (error) {
      if (!request.signal.aborted) setIssue(error instanceof Error && messages[error.message] ? error.message : "worker_unavailable");
    } finally {
      if (!request.signal.aborted) setRunning(false);
    }
  }

  const json = result ? JSON.stringify(result.portrait, null, 2) : "";

  function startEdit() {
    if (!result || !settings) return;
    setCopyStatus("idle");
    setEditIssue(undefined);
    setEdit({ character: { name: result.character.name }, settings, shoot: result.shoot, json });
  }

  function editSettings(patch: Partial<PersonaSettings>) {
    setEdit(current => current && { ...current, settings: { ...current.settings, ...patch } });
  }

  async function saveEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !edit || saving) return;
    const portrait = parseStored<unknown>(edit.json);
    const profile = { portrait, character: { name: edit.character.name.trim() }, settings: edit.settings, shoot: edit.shoot };
    if (!isStructuredPersona(profile)) {
      const content = { ...profile, portrait: selected.profile.portrait };
      if (isStructuredPersona(content)) {
        if (jsonDetails.current) jsonDetails.current.open = true;
        setEditIssue(["Check the format and required fields in the visual settings JSON.", "请检查视觉设定 JSON 的格式和必填字段。"]);
      } else {
        setEditIssue(messages.invalid_profile);
      }
      return;
    }
    setEditIssue(undefined);
    setSaving(true);
    try {
      if (selected.revision) {
        const response = await fetch(personaEndpoint, {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: selected.id, revision: selected.revision, profile }),
        });
        const body = await response.json();
        if (!response.ok || !body.record) throw new Error(body.error || "save_unavailable");
        writeGeneratorStorage(`${teamStorageKey}:etag`, "");
        writeGeneratorStorage(teamStorageKey, JSON.stringify(team.map(row => row.id === selected.id ? body.record : row)));
      } else {
        storeProfile({ id: selected.id, profile });
      }
      setEdit(undefined);
    } catch (error) {
      setEditIssue(error instanceof Error && messages[error.message] || messages.save_unavailable);
    } finally {
      setSaving(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(json);
      setCopyStatus("copied");
    } catch {
      jsonBox.current?.focus();
      jsonBox.current?.select();
      setCopyStatus("manual");
    }
  }

  function download() {
    if (!result) return;
    const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${result.portrait.prompt_id}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <Tabs.Root className={workbenchStyles.candidateScriptGroup} value={activeTab} onValueChange={id => {
    setSelectedId(id);
    setCopyStatus("idle");
  }}>
    {customer && loginPrompt > 0 && <div hidden><CustomerAccount key={loginPrompt} email={null} autoOpen returnTo="/script-lab/persona-generator" /></div>}
    <Tabs.List className={`${workbenchStyles.scriptNames} ${styles.personaTabs}`} aria-label={t(["Persona management", "人设管理"])}>
      {records.map(({ id, profile }) => <Tabs.Trigger key={id} value={id} disabled={Boolean(edit) && activeTab !== id}>
        <strong className={styles.characterName}>{profile.character.name}</strong>
      </Tabs.Trigger>)}
      <Tabs.Trigger value={createPersonaTab} disabled={Boolean(edit)}>
        <Plus size={15} aria-hidden="true" /> <strong>{t(["Generate persona", "生成人设"])}</strong>
      </Tabs.Trigger>
    </Tabs.List>
    <Tabs.Content value={createPersonaTab} asChild>
      <Card className={`${styles.panel} ${workbenchStyles.candidateTabPanel}`}>
        <form className={styles.form} onSubmit={event => void submit(event)}>
          <div className={styles.notes}>
            <h2 id={`${fieldId}-background`}>{t(["Character background", "人物背景"])}</h2>
            <p className={styles.muted} id={`${fieldId}-background-help`}>{t(["Describe the character or their story. Reference images are optional.", "写下人物背景、任务或创作要求，参考图可选。"])}</p>
            <textarea aria-labelledby={`${fieldId}-background`} aria-describedby={`${fieldId}-background-help`}
              rows={5} maxLength={personaUpload.maxNotesLength} value={notes} disabled={running}
              placeholder={t(["For example, a bike commuter who teaches neighbors to do basic repairs on weekends.", "例如一位骑行通勤者，周末在社区教邻居修车，性格务实，习惯先动手再解释。"])}
              onChange={event => setNotes(event.target.value)} />
          </div>
          <div className={styles.heading}>
            <h3>{t(["Reference images (optional)", "参考图（选填）"])}</h3>
            <span className={styles.muted}>{refs.length} / {personaUpload.maxImages}</span>
          </div>
          <p className={styles.muted}>{t([
            "Upload JPG, PNG, or WebP images of the same character. At least one should show the face clearly.",
            "上传同一人物的 JPG、PNG 或 WebP 图片，至少一张能看清面部。",
          ])}</p>
          <input type="file" multiple accept={personaUpload.types.join(",")} ref={picker} hidden onChange={choose} />
          {refs.length > 0 && <fieldset className={styles.references} disabled={running}>
            <legend>{t(["Anchor image", "主参考图"])}</legend>
            <label className={styles.auto}>
              <input type="radio" name={fieldId} checked={anchor === null} onChange={() => setAnchor(null)} />
              {t(["Let AI choose", "由 AI 选择"])}
            </label>
            <ul className={styles.thumbnails}>
              {refs.map((item, index) => <li key={item.id} data-selected={anchor === item.id || undefined}>
                {/* Browser-local object URLs should not go through the image optimizer. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={item.preview} alt={t([`Reference ${index + 1}`, `参考图 ${index + 1}`])} />
                <div className={styles.thumbActions}>
                  <label title={item.file.name}>
                    <input type="radio" name={fieldId} checked={anchor === item.id} onChange={() => setAnchor(item.id)}
                      aria-label={t([`Use reference ${index + 1} as anchor`, `将参考图 ${index + 1} 设为主参考`])} />
                    <span>{t([`Image ${index + 1}`, `图 ${index + 1}`])}</span>
                  </label>
                  <Button variant="ghost" size="small" iconOnly leadingIcon={X} disabled={running}
                    aria-label={t([`Remove reference ${index + 1}`, `移除参考图 ${index + 1}`])} onClick={() => remove(item)} />
                </div>
              </li>)}
            </ul>
          </fieldset>}
          <Button variant="secondary" className={refs.length ? styles.add : styles.upload} leadingIcon={ImagePlus}
            disabled={running || refs.length >= personaUpload.maxImages} onClick={() => picker.current?.click()}>
            {refs.length ? t(["Add reference images", "添加参考图"]) : t(["Upload reference images", "上传参考图"])}
          </Button>
          {issue && <p className={styles.error} role="alert">{messages[issue] ? t(messages[issue]) : issue}</p>}
          {running && <p className={styles.muted} role="status">{t(["AI Video is drafting the character and filming setup…", "AI Video 正在撰写人物和拍摄设定…"])}</p>}
          <div className={styles.actions}>
            <Button type="submit" disabled={running || Boolean(edit) || (!refs.length && !notes.trim())} leadingIcon={Sparkles}>
              {running ? t(["Generating…", "生成中…"]) : t(["Generate persona", "生成人设"])}
            </Button>
          </div>
        </form>
      </Card>
    </Tabs.Content>
    {activeTab !== createPersonaTab && selected && <Tabs.Content value={selected.id} asChild>
      <Card className={`${styles.panel} ${workbenchStyles.candidateTabPanel}`}>
        <div className={styles.heading}>
          <h2>{t(["01｜Character profile", "01｜人物设定"])}</h2>
          {result && !edit && <Button variant="secondary" size="small" leadingIcon={Pencil} disabled={running || saving} onClick={() => canManage ? startEdit() : setLoginPrompt(value => value + 1)}>
            {t(["Edit character", "编辑人设"])}
          </Button>}
        </div>
        {!edit && local.some(row => row.id === selected.id) && <div className={styles.actions}>
          <Button type="button" size="small" disabled={saving} onClick={() => void confirmGeneratedPersona()}>
            {confirmation?.id === selected.id && confirmation.retryNotification
              ? t(["Retry Slack notification", "重试 Slack 通知"])
              : t(["Confirm persona", "确认人设"])}
          </Button>
        </div>}
        {confirmation?.id === selected.id && <p className={styles.muted} role="status">{t(confirmation.message)}</p>}
        {result && settings && <form className={styles.profile} onSubmit={event => void saveEdit(event)}>
          {edit ? <label className={styles.notes}>
            <span>{t(["Character name", "角色姓名"])}</span>
            <input className={styles.field} required maxLength={100} value={edit.character.name} disabled={saving}
              onChange={event => setEdit({ ...edit, character: { ...edit.character, name: event.target.value } })} />
          </label> : <h3 className={styles.profileName}>{result.character.name}</h3>}
          {edit ? <>
            <label className={styles.notes}><span>{t(["Role subtitle", "角色副标题"])}</span>
              <input className={styles.field} maxLength={1600} value={edit.settings.subtitle} disabled={saving}
                onChange={event => editSettings({ subtitle: event.target.value })} />
            </label>
            <label className={styles.notes}><span>{t(["Character introduction", "人物简介"])}</span>
              <textarea className={styles.field} rows={3} maxLength={2500} value={edit.settings.introduction} disabled={saving}
                onChange={event => editSettings({ introduction: event.target.value })} />
            </label>
          </> : <>
            {settings.subtitle && <p className={styles.subtitle}>{settings.subtitle}</p>}
            {settings.introduction && <p className={styles.introduction}>{settings.introduction}</p>}
          </>}
          {personaSettingGroups.map(group => <section key={group} className={styles.settingGroup}>
            <h3>{t(groupLabels[group].heading)}</h3>
            {group === "localization" && (edit ? <label className={styles.notes}><span>{t(["Adaptation notes", "变版说明"])}</span>
              <textarea className={styles.field} rows={3} maxLength={2500} value={edit.settings.localizationIntro} disabled={saving}
                onChange={event => editSettings({ localizationIntro: event.target.value })} />
            </label> : settings.localizationIntro && <p className={styles.introduction}>{settings.localizationIntro}</p>)}
            <SettingTable group={group} rows={(edit?.settings ?? settings)[group]} disabled={saving} t={t}
              update={edit ? rows => editSettings({ [group]: rows }) : undefined} />
          </section>)}
          <section className={styles.settingGroup}>
            <h3>{t(["Filming setup", "拍摄设定"])}</h3>
            <table className={styles.settingTable} aria-label={t(["Filming setup", "拍摄设定"])}>
              <thead><tr><th scope="col">{t(["Dimension", "维度"])}</th><th scope="col">{t(["Production setting", "制作设定"])}</th></tr></thead>
              <tbody>{personaShootFields.map(key => <tr key={key}>
                <th scope="row">{t(shootLabels[key])}</th>
                <td>{edit ? <textarea className={styles.field} aria-label={t(shootLabels[key])} required maxLength={1600} rows={3}
                  value={edit.shoot[key]} disabled={saving} onChange={event => setEdit({ ...edit, shoot: { ...edit.shoot, [key]: event.target.value } })} />
                  : result.shoot[key]}</td>
              </tr>)}</tbody>
            </table>
            <details className={styles.visual} ref={jsonDetails} key={selected?.id}>
              <summary>{t(["Visual settings JSON", "视觉设定 JSON"])}<ChevronDown size={16} aria-hidden /></summary>
              <div className={styles.visualContent}>
                {!edit && <div className={styles.actions}>
                  <Button variant="secondary" size="small" leadingIcon={copyStatus === "copied" ? Check : Copy} onClick={() => void copy()}>
                    {copyStatus === "copied" ? t(["Copied", "已复制"]) : t(["Copy JSON", "复制 JSON"])}
                  </Button>
                  <Button variant="secondary" size="small" leadingIcon={Download} onClick={download}>{t(["Download", "下载"])}</Button>
                </div>}
                <textarea className={styles.json} ref={jsonBox} lang="en" readOnly={!edit} disabled={saving} value={edit?.json ?? json} spellCheck={false}
                  onChange={event => { if (edit) setEdit({ ...edit, json: event.target.value }); }}
                  aria-label={t(["Visual settings JSON", "视觉设定 JSON"])} />
                {copyStatus === "manual" && <p className={styles.muted} role="status">{t(["Press your copy shortcut to copy the selected JSON.", "已选中 JSON，可用复制快捷键。"])}</p>}
              </div>
            </details>
          </section>
          {editIssue && <p className={styles.error} role="alert">{t(editIssue)}</p>}
          {edit && <div className={styles.actions}>
            <Button type="submit" size="small" leadingIcon={Check} disabled={saving}>{saving ? t(["Saving…", "保存中…"]) : t(["Save changes", "保存修改"])}</Button>
            <Button size="small" variant="secondary" disabled={saving} onClick={() => { setEdit(undefined); setEditIssue(undefined); }}>{t(["Cancel", "取消"])}</Button>
          </div>}
        </form>}
        {canConfigureWebhook && selected.revision && !edit && <PersonaWebhookForm key={selected.id} id={selected.id} customer={customer} t={t} />}
      </Card>
    </Tabs.Content>}
  </Tabs.Root>;
}
