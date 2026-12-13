"use client";

import type { LocalizedText } from "@/lib/script-lab-project";
import { defaultScriptLabProvider, type ScriptLabProvider } from "@/lib/script-lab-provider";
import { useGeneratorStorage, writeGeneratorStorage } from "./use-generator-selection";
import styles from "./generation-provider.module.css";

export function useGenerationProvider(scope: string) {
  const key = `script-lab:internal:provider:v1:${scope}`;
  const provider = useGeneratorStorage(key) === "chatgpt" ? "chatgpt" : defaultScriptLabProvider;
  return [provider, (value: ScriptLabProvider) => writeGeneratorStorage(key, value)] as const;
}

export function GenerationProvider({ provider, onChange, disabled, t }: {
  provider: ScriptLabProvider; onChange: (value: ScriptLabProvider) => void; disabled?: boolean; t: (pair: LocalizedText) => string;
}) {
  return <select className={styles.provider} aria-label={t(["Generation provider", "生成方式"])}
    value={provider} disabled={disabled} onChange={event => onChange(event.target.value === "chatgpt" ? "chatgpt" : "grok")}>
    <option value="grok">Grok Bot</option>
    <option value="chatgpt">ChatGPT</option>
  </select>;
}
