import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import type { LocalizedText } from "@/lib/script-lab-project";
import type { CombinationElement } from "@/lib/script-lab-sample-batch";
import styles from "./workbench.module.css";

export function CombinationTags({ elements, t, children }: {
  elements: readonly CombinationElement[];
  t: (text: LocalizedText) => string;
  children?: ReactNode;
}) {
  const tags = <span className={`${styles.combination} ${styles.candidateDifferences}`}>
    {elements.map(element => <span key={`${element.key}:${element.code}`} data-dimension={element.key}>
      <span>{t(element.name)}</span> <strong><code>{element.code}</code> {t(element.label)}</strong>
    </span>)}
  </span>;
  if (elements.length < 2 && !children) return tags;
  return <details className={styles.compactCombination}>
    <summary>
      {tags}
      <span className={styles.combinationChevron} title={t(["Show or hide combination details", "展开或收起组合详情"])}>
        <ChevronDown size={16} aria-hidden="true" />
        <span className="sr-only">{t(["Show or hide combination details", "展开或收起组合详情"])}</span>
      </span>
    </summary>
    {children}
  </details>;
}

export function ScriptDetailSections({ t, introduction, combination, opening, body, storyboard, storyboardHeading, sceneExecution, rationale, compliance, footer }: {
  t: (text: LocalizedText) => string;
  introduction?: ReactNode;
  combination: ReactNode;
  opening: ReactNode;
  body: ReactNode;
  storyboard: ReactNode;
  storyboardHeading?: LocalizedText;
  sceneExecution?: ReactNode;
  rationale?: ReactNode;
  compliance?: ReactNode;
  footer?: ReactNode;
}) {
  return <div className={styles.storyboardSections}>
    {introduction}
    <section>
      <h3>{t(["Combination elements", "组合元素"])}</h3>
      {combination}
    </section>
    <section>
      <h3>{t(["Opening hook", "前 3 秒 Hook"])}</h3>
      {opening}
    </section>
    <section>
      <h3>{t(["Script text", "剧本正文"])}</h3>
      {body}
    </section>
    <section>
      <h3>{t(storyboardHeading ?? ["Storyboard", "分镜"])}</h3>
      {storyboard}
    </section>
    {rationale && <section>
      <h3>{t(["Creative rationale", "底层逻辑"])}</h3>
      {rationale}
      {sceneExecution && <>
        <h4>{t(["Scene and execution", "场景与执行"])}</h4>
        {sceneExecution}
      </>}
    </section>}
    {compliance && <section>
      <h3>{t(["Compliance self-check", "合规自检"])}</h3>
      {compliance}
    </section>}
    {footer}
  </div>;
}
