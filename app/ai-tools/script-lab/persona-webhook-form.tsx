"use client";

import { useState, type FormEvent } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/base/buttons/button";
import type { LocalizedText } from "@/lib/script-lab-project";
import styles from "./persona-generator.module.css";

const errorText: Record<string, LocalizedText> = {
  invalid_webhook_url: ["Paste the HTTPS URL shown in the Grok Bot routine.", "请粘贴 Grok Bot 自动任务里显示的 HTTPS URL。"],
  invalid_webhook_key: ["Paste the Webhook key or Bearer value.", "请粘贴 Webhook 密钥或 Bearer 值。"],
  configuration_unavailable: ["Webhook configuration is temporarily unavailable.", "暂时无法读取或保存 Webhook 配置。"],
};

export function PersonaWebhookForm({ id, customer, t }: { id: string; customer: boolean; t: (label: LocalizedText) => string }) {
  const endpoint = customer ? "/script-lab/persona/webhook" : "/ai-tools/script-lab/persona/webhook";
  const [status, setStatus] = useState<"environment" | "missing" | "configured">();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [issue, setIssue] = useState<LocalizedText>();
  const unavailable = errorText.configuration_unavailable;

  async function readStatus() {
    if (loading || status) return;
    setLoading(true);
    setIssue(undefined);
    try {
      const response = await fetch(`${endpoint}?id=${encodeURIComponent(id)}`, { cache: "no-store" });
      if (!response.ok) throw new Error();
      setStatus((await response.json()).status);
    } catch {
      setIssue(unavailable);
    } finally {
      setLoading(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    setSaving(true);
    setSaved(false);
    setIssue(undefined);
    try {
      const response = await fetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, url: fields.get("url"), key: fields.get("key") }),
      });
      const data = await response.json();
      if (!response.ok) {
        setIssue(errorText[data.error] ?? unavailable);
        return;
      }
      form.reset();
      setStatus(data.status);
      setSaved(true);
    } catch {
      setIssue(unavailable);
    } finally {
      setSaving(false);
    }
  }

  return <details className={styles.visual} onToggle={event => { if (event.currentTarget.open) void readStatus(); }}>
    <summary>{t(["Grok Bot configuration", "Grok Bot 配置"])}<ChevronDown size={16} aria-hidden /></summary>
    <div className={styles.visualContent}>
      {loading && <p className={styles.muted} role="status">{t(["Loading configuration…", "正在加载配置…"])}</p>}
      {status === "environment" && <p className={styles.muted}>
        {t(["Ellie Brooks uses her existing Webhook configuration.", "Ellie Brooks 正在使用现有 Webhook 配置。"])}
      </p>}
      {(status === "configured" || status === "missing") && <form className={styles.profile} onSubmit={event => void save(event)} autoComplete="off">
        <p className={styles.muted} role="status">{t(saved ? ["Configuration saved.", "配置已保存。"] :
          status === "configured" ? ["Configured. Enter both values to replace the credentials.", "已配置。重新填写两项可替换现有凭据。"] :
            ["Paste both values from this persona’s Grok Bot routine.", "请填入这个人设对应的 Grok Bot 自动任务中的两项配置。"])}</p>
        <label className={styles.notes}>
          <span>Webhook URL</span>
          <input className={styles.field} name="url" type="url" maxLength={4096} required disabled={saving} spellCheck={false} />
        </label>
        <label className={styles.notes}>
          <span>{t(["Webhook key", "Webhook 密钥"])}</span>
          <input className={styles.field} name="key" type="password" autoComplete="new-password" maxLength={2055} required disabled={saving} />
        </label>
        <div className={styles.actions}><Button type="submit" size="small" disabled={saving}>
          {t(saving ? ["Saving…", "保存中…"] : ["Save configuration", "保存配置"])}
        </Button></div>
      </form>}
      {issue && <p className={styles.error} role="alert">{t(issue)}</p>}
    </div>
  </details>;
}
