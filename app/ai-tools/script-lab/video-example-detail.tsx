import type { LocalizedText } from "@/lib/script-lab-project";
import type { VideoExample } from "@/lib/script-lab-video-example";
import { CombinationTags, ScriptDetailSections } from "./script-detail-sections";
import styles from "./workbench.module.css";

export function VideoExampleDetail({ video, t }: {
  video: VideoExample;
  t: (value: LocalizedText) => string;
}) {
  const { youtubeId, performance, analysis } = video;
  const matchedVariables = analysis?.matchedVariables;
  const title = t(video.title);
  const watchUrl = `https://www.youtube.com/watch?v=${youtubeId}`;
  const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
  const number = new Intl.NumberFormat(t(["en-US", "zh-CN"]), { maximumFractionDigits: 2 });
  const missing = <p className={styles.muted}>{t(["Video analysis pending", "视频分析待补充"])}</p>;
  const metrics = [
    { label: t(["Impressions", "展示量"]), value: number.format(performance.impressions) },
    { label: t(["Spend", "花费"]), value: currency.format(performance.spend) },
    { label: t(["Attributed purchases", "购买归因"]), value: number.format(performance.purchases) },
    { label: t(["Purchase value", "购买转化价值"]), value: currency.format(performance.purchaseValue) },
    { label: "ROAS", value: performance.spend > 0 ? `${number.format(performance.purchaseValue / performance.spend)}×` : "—" },
  ];

  return <ScriptDetailSections t={t}
    introduction={<section className={styles.videoExampleOverview} aria-label={t(["Video and performance", "视频与表现"])}>
      <div className={styles.videoExamplePlayer}>
        <iframe src={`https://www.youtube-nocookie.com/embed/${youtubeId}`} title={title} loading="lazy"
          referrerPolicy="strict-origin-when-cross-origin" allow="encrypted-media; picture-in-picture" allowFullScreen />
        <a href={watchUrl} target="_blank" rel="noreferrer">{t(["Open original on YouTube", "在 YouTube 查看原片"])}</a>
      </div>
      <div>
        <h3>Google Ads · Performance Max</h3>
        <p className={styles.muted}><time dateTime={performance.start}>{performance.start}</time> – <time dateTime={performance.end}>{performance.end}</time> · USD</p>
        <dl className={styles.briefFields}>
          {metrics.map(metric => <div key={metric.label}><dt>{metric.label}</dt><dd>{metric.value}</dd></div>)}
        </dl>
      </div>
    </section>}
    combination={matchedVariables?.length ? <CombinationTags elements={matchedVariables} t={t}>
      <dl className={styles.briefFields}>
        {matchedVariables.map(element => <div key={`${element.key}:${element.code}`}>
          <dt>{t(element.name)} · {t(element.label)}</dt><dd>{t(element.evidence)}</dd>
        </div>)}
      </dl>
    </CombinationTags> : analysis ? <dl className={styles.briefFields}>
      {analysis.combination.map(element => <div key={element.dimension[0]}>
        <dt>{t(element.dimension)}</dt><dd>{t(element.value)}</dd>
      </div>)}
    </dl> : missing}
    opening={analysis ? <p>{t(analysis.hook)}</p> : missing}
    body={analysis ? <p className={styles.videoExampleScript}>{t(analysis.script)}</p> : missing}
    storyboard={analysis ? <div className={styles.tableWrap} tabIndex={0} role="region" aria-label={t(["Storyboard", "分镜"])}>
      <table className={styles.table}>
        <thead><tr><th scope="col">{t(["Time", "时间"])}</th><th scope="col">{t(["Visual", "画面"])}</th>
          <th scope="col">{t(["Original copy or dialogue", "原片文案或台词"])}</th></tr></thead>
        <tbody>{analysis.storyboard.map(scene => <tr key={scene.time}>
          <td>{scene.time}</td><td>{t(scene.visual)}</td><td>{t(scene.copy)}</td>
        </tr>)}</tbody>
      </table>
    </div> : missing}
    rationale={analysis && <p>{t(analysis.rationale)}</p>}
  />;
}
