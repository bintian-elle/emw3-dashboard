import { useEffect, useRef, useState } from "react";
import { Check, Link2 } from "lucide-react";
import { Button } from "@/components/base/buttons/button";
import type { LocalizedText } from "@/lib/script-lab-project";
import type { VideoExample } from "@/lib/script-lab-video-example";
import { CombinationTags, ScriptDetailSections } from "./script-detail-sections";
import styles from "./workbench.module.css";

type Translate = (value: LocalizedText) => string;

function VideoExampleLinkActions({ url, t }: { url: string; t: Translate }) {
  const [status, setStatus] = useState<"idle" | "copied" | "manual">("idle");
  const manualLink = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (status === "manual") {
      manualLink.current?.focus();
      manualLink.current?.select();
    }
    if (status !== "copied") return;
    const timer = window.setTimeout(() => setStatus("idle"), 2000);
    return () => window.clearTimeout(timer);
  }, [status]);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url);
      setStatus("copied");
    } catch {
      setStatus("manual");
      manualLink.current?.focus();
      manualLink.current?.select();
    }
  }

  return <>
    <div className={styles.videoExampleVideoActions}>
      <Button type="button" size="small" variant="secondary" leadingIcon={status === "copied" ? Check : Link2}
        onClick={() => void copyLink()}>
        {status === "copied" ? t(["Copied", "已复制"]) : t(["Copy video link", "复制视频链接"])}
      </Button>
    </div>
    <p role="status" className="sr-only">{status === "copied" && t(["Video link copied", "视频链接已复制"])}</p>
    {status === "manual" && <label className={styles.videoExampleManualLink}>
      {t(["Select and copy the video link", "选中并复制视频链接"])}
      <input type="url" readOnly ref={manualLink} value={url} onFocus={event => event.currentTarget.select()} />
    </label>}
  </>;
}

const platformNames = { youtube: "Google Ads · Performance Max", tiktok: "TikTok", "tiktok-top-ad": "TikTok Top Ads", instagram: "Instagram" };
const platformMetricLabels: Record<string, LocalizedText> = {
  likes: ["Likes", "点赞"], comments: ["Comments", "评论"], plays: ["Plays", "播放量"],
  views: ["Views", "播放量"], ctr: ["CTR rank", "CTR 排位"], budget: ["Budget tier", "预算等级"],
};

export function VideoExampleDetail({ video, internal, t, onRetry, submitting }: {
  video: VideoExample;
  internal: boolean;
  t: Translate;
  onRetry?: (url: string) => void;
  submitting?: boolean;
}) {
  const { youtubeId, source, mediaUrl, performance, analysis } = video;
  const platform = source?.platform ?? "youtube";
  const matchedVariables = analysis?.matchedVariables;
  const title = t(video.title);
  const watchUrl = source?.url ?? `https://www.youtube.com/watch?v=${youtubeId}`;
  const playerUrl = platform === "youtube" ? `https://www.youtube-nocookie.com/embed/${source?.id ?? youtubeId}`
    : platform === "tiktok" ? `https://www.tiktok.com/player/v1/${source?.id}`
    : platform === "instagram" ? `${watchUrl}embed/` : undefined;
  const currencyCode = performance?.currency && /^[A-Z]{3}$/.test(performance.currency) ? performance.currency : "USD";
  const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: currencyCode });
  const number = new Intl.NumberFormat(t(["en-US", "zh-CN"]), { maximumFractionDigits: 2 });
  const pending = video.analysisStatus === "queued" || video.analysisStatus === "running";
  const failed = video.analysisStatus === "failed";
  const pendingText = t(["AI analysis in progress", "AI 生成中"]);
  const unavailable = t(["Unavailable", "暂无"]);
  const errors = {
    youtube_login_required: t(["YouTube requires sign-in on EC2 to play this video.", "YouTube 要求 EC2 登录才能播放这条视频。"]),
    video_unavailable: t(["EC2 could not read the source video.", "EC2 暂时无法读取原片。"]),
    analysis_failed: t(["Video analysis failed.", "视频分析失败。"]),
  };
  const missing = <p className={styles.muted}>{pending ? pendingText : failed ? unavailable : t(["Video analysis pending", "视频分析待补充"])}</p>;
  const format = (value: number | null | undefined, formatter: Intl.NumberFormat) =>
    value == null ? unavailable : formatter.format(value);
  const advertisingMetrics = [
    { label: t(["Impressions", "展示量"]), value: format(performance?.impressions, number) },
    { label: t(["Spend", "花费"]), value: format(performance?.spend, currency) },
    { label: t(["Attributed purchases", "购买归因"]), value: format(performance?.purchases, number) },
    { label: t(["Purchase value", "购买转化价值"]), value: format(performance?.purchaseValue, currency) },
    { label: "ROAS", value: performance?.spend == null || performance.purchaseValue == null ? unavailable
      : performance.spend > 0 ? `${number.format(performance.purchaseValue / performance.spend)}×` : "—" },
  ];
  const availableMetrics = new Map((video.platformMetrics ?? []).map(item => [item.label, item.value]));
  const expectedMetrics = platform === "tiktok-top-ad" ? ["likes", "ctr", "budget"] : ["plays", "likes", "comments"];
  const sourceMetrics = expectedMetrics.map(label => ({
    label: t(platformMetricLabels[label]),
    value: availableMetrics.get(label) ?? (label === "plays" ? availableMetrics.get("views") : undefined) ?? unavailable,
  }));
  const metrics = platform === "youtube" ? advertisingMetrics : [...sourceMetrics, ...advertisingMetrics.slice(0, 2)];

  return <ScriptDetailSections t={t}
    introduction={<section className={styles.videoExampleOverview} aria-label={t(["Video and performance", "视频与表现"])}>
      <div className={styles.videoExamplePlayer}>
        {mediaUrl ? <video controls playsInline preload="metadata" src={mediaUrl} aria-label={title} />
          : playerUrl ? <iframe src={playerUrl} title={title} loading="lazy" data-platform={platform}
          referrerPolicy="strict-origin-when-cross-origin"
          allow={internal && platform === "youtube" ? "encrypted-media; picture-in-picture; clipboard-write https://www.youtube-nocookie.com" : "encrypted-media; picture-in-picture"} allowFullScreen />
          : <p className={styles.videoExampleNoPreview}>{pending ? pendingText : t(["Video preview unavailable", "暂无视频预览"])}</p>}
        {internal ? <VideoExampleLinkActions key={watchUrl} url={watchUrl} t={t} />
          : <a href={watchUrl} target="_blank" rel="noreferrer">{t(["Open original on YouTube", "在 YouTube 查看原片"])}</a>}
      </div>
      <div>
        <h3>{platformNames[platform]}</h3>
        {performance && <p className={styles.muted}><time dateTime={performance.start}>{performance.start}</time> – <time dateTime={performance.end}>{performance.end}</time> · {currencyCode}</p>}
        {platform !== "youtube" && video.platformMetricsObservedAt && <p className={styles.muted}>
          {video.platformMetricsMarket && `${video.platformMetricsMarket} · `}
          <time dateTime={video.platformMetricsObservedAt}>{video.platformMetricsObservedAt.slice(0, 10)}</time>
        </p>}
        <dl className={styles.briefFields}>
          {metrics.map(metric => <div key={metric.label}><dt>{metric.label}</dt><dd>{metric.value}</dd></div>)}
        </dl>
        {(pending || failed) && <div className={styles.videoExampleStatus}>
          <p role="status" className={styles.muted}>{pending ? pendingText : errors[video.analysisError ?? "analysis_failed"]}</p>
          {failed && onRetry && <Button variant="secondary" size="small" disabled={submitting} onClick={() => onRetry(watchUrl)}>
            {t(["Retry analysis", "重试分析"])}
          </Button>}
        </div>}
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
    rationale={analysis ? <p>{t(analysis.rationale)}</p> : pending || failed ? missing : undefined}
  />;
}
