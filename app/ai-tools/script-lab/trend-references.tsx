import { ChevronDown, ChevronUp, ExternalLink, Play, Plus, TrendingUp, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useEffect, useId, useRef, useState } from "react";
import { CustomerAccount } from "@/app/script-lab/customer-account";
import { Card } from "@/components/ui/card";
import type { LocalizedText } from "@/lib/script-lab-project";
import { emptyTrendFeed, isPublishableTrend, trendMarkets, trendSources, type TrendFeed, type TrendItem, type TrendSource } from "@/lib/script-lab-trends";
import { useGeneratorStorage, writeGeneratorStorage } from "./use-generator-selection";
import styles from "./trends.module.css";
import candidateStyles from "./workbench.module.css";

type Translate = (text: LocalizedText) => string;

const metricNames = {
  date: ["Published", "发布日期"],
  views: ["Views", "播放"], likes: ["Likes", "点赞"], comments: ["Comments", "评论"],
  ctr: ["CTR rank", "CTR 排位"], budget: ["Budget", "预算"], volume: ["Search volume", "搜索量"],
} satisfies Record<string, LocalizedText>;
const metricLabels: Readonly<Partial<Record<string, LocalizedText>>> = metricNames;
const metricFormatter = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const names: Record<TrendSource, string> = { tiktok: "TikTok", instagram: "Instagram", google: "Google Trends" };
const marketNames: Record<typeof trendMarkets[number], LocalizedText> = {
  GB: ["United Kingdom", "英国"],
  US: ["United States", "美国"],
  DE: ["Germany", "德国"],
  NL: ["Netherlands", "荷兰"],
  FR: ["France", "法国"],
  CH: ["Switzerland", "瑞士"],
  ES: ["Spain", "西班牙"],
  IT: ["Italy", "意大利"],
};
function Preview({ item, customer, t }: { item: TrendItem; customer: boolean; t: Translate }) {
  const ref = useRef<HTMLVideoElement>(null);
  const video = item.kind === "ad"
    ? item.video ?? (item.mediaId && `${customer ? "/script-lab" : "/api/script-lab"}/trend-media/${item.mediaId}`)
    : item.video;
  function stop() {
    const player = ref.current;
    if (!player) return;
    player.pause();
    player.currentTime = 0;
  }
  return (
    <div className={styles.visual} onPointerEnter={event => {
      if (event.pointerType === "mouse" && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
        void ref.current?.play().catch(() => undefined);
      }
    }} onPointerLeave={stop}>
      {video ? <video ref={ref} src={video} poster={item.cover} muted playsInline preload="none"
        onTimeUpdate={event => { if (event.currentTarget.currentTime >= 3) event.currentTarget.pause(); }} />
        // Supplier thumbnail URLs are signed and can change between snapshots.
        // eslint-disable-next-line @next/next/no-img-element
        : item.cover ? <img src={item.cover} alt="" loading="lazy" />
        : <TrendingUp size={46} aria-hidden="true" />}
      {video ? <Dialog.Root onOpenChange={open => { if (open) stop(); }}>
        <Dialog.Trigger asChild>
          <button type="button" className={styles.playCover} aria-label={t([ `Play ${item.title}`, `播放 ${item.title}` ])}>
            <span className={styles.play}><Play size={20} aria-hidden="true" /></span>
          </button>
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className={styles.playerOverlay} />
          <Dialog.Content className={styles.playerDialog} aria-describedby={undefined}>
            <header><Dialog.Title>{item.title}</Dialog.Title>
              <Dialog.Close aria-label={t(["Close video", "关闭视频"])}><X size={20} /></Dialog.Close>
            </header>
            <video src={video} poster={item.cover} controls autoPlay playsInline />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root> : item.kind === "video" && <a href={item.url} target="_blank" rel="noreferrer" aria-label={item.title} className={styles.play}><Play size={20} /></a>}
    </div>
  );
}

function WeeklyVideo({ item, t }: { item: TrendItem & { weekly: NonNullable<TrendItem["weekly"]> }; t: Translate }) {
  const [playing, setPlaying] = useState(false);
  const [failedCover, setFailedCover] = useState<string>();
  const { weekly } = item;
  const postId = item.id.split(":").at(-1);
  const instagramPath = item.url.match(/^https:\/\/(?:www\.)?instagram\.com(\/(?:reel|p)\/[A-Za-z0-9_-]+)\/?$/)?.[1];
  const embed = weekly.platform === "tiktok" && /^\d{15,24}$/.test(postId ?? "")
    ? `https://www.tiktok.com/player/v1/${postId}?autoplay=1&description=0`
    : weekly.platform === "instagram" && instagramPath
      ? `https://www.instagram.com${instagramPath}/embed/` : undefined;
  const views = weekly.performance.match(/([\d,.]+\s*[KMB]?)\s+views\b/i)?.[1];
  const publicMetrics = (["views", "likes", "comments"] as const).map(label => {
    const value = item.metrics.find(metric => metric.label === label)?.value;
    return { label, value: value && /^\d+$/.test(value) ? metricFormatter.format(Number(value)) : (label === "views" ? views : undefined) ?? "—" };
  });
  const posted = weekly.performance.match(/\bposted\s+([A-Za-z]{3}\s+\d{1,2})/i)?.[1];
  return <Card className={`${styles.card} ${styles.weeklyCard}`}>
    <div className={styles.media}>
      <div className={styles.visual}>
        {!playing && item.cover && item.cover !== failedCover && (
          // Supplier thumbnails are refreshed with the source post.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={item.cover} alt="" loading="lazy" referrerPolicy="no-referrer"
            onError={() => setFailedCover(item.cover)} />
        )}
        {playing && embed ? <iframe className={styles.weeklyEmbed} src={embed} title={item.title}
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen />
          : embed ? <button type="button" className={styles.playCover}
            aria-label={t([`Play ${item.title}`, `播放 ${item.title}`])} onClick={() => setPlaying(true)}>
            <span className={styles.play}><Play size={20} aria-hidden="true" /></span>
          </button> : <TrendingUp size={46} aria-hidden="true" />}
      </div>
      {!playing && <div className={styles.badges}><span>{names[weekly.platform]}</span></div>}
    </div>
    <dl className={styles.metrics} title={weekly.performance || undefined}>
      {publicMetrics.map(metric => <div key={metric.label}>
        <dt>{t(metricNames[metric.label])}</dt><dd>{metric.value}</dd>
      </div>)}
    </dl>
    <CreativeSummary item={item} t={t} titleDetail={posted ? `${t(metricNames.date)} ${posted}` : undefined} />
  </Card>;
}

function CreativeSummary({ item, t, titleDetail }: { item: TrendItem; t: Translate; titleDetail?: string }) {
  const [expanded, setExpanded] = useState(false);
  const [clipped, setClipped] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const id = useId();
  const hook = item.hook ? t(item.hook) : "";
  const takeaway = item.takeaway ? t(item.takeaway) : "";
  const sourceBreakdown = item.videoAnalysis?.sourceBreakdown;
  const sheetAnalysis = item.weekly?.analysis;
  const hookLabel = item.analysisBasis === "cover" ? t(["Cover hook", "封面钩子"]) : t(["Hook", "开头钩子"]);

  useEffect(() => {
    if (expanded || !body.current) return;
    const lines = Array.from(body.current.querySelectorAll("p"));
    const observer = new ResizeObserver(() => {
      setClipped(lines.some(line => line.scrollHeight > line.clientHeight + 1));
    });
    lines.forEach(line => observer.observe(line));
    return () => observer.disconnect();
  }, [expanded, hook, takeaway, hookLabel]);

  return <div className={styles.summary} data-expanded={expanded}>
    <h2 title={item.title}>{item.rank ? `#${item.rank} ` : ""}{item.title}</h2>
    {titleDetail && <p>{titleDetail}</p>}
    <div>
      <div
        ref={body}
        id={id}
        className={expanded ? styles.expandedSummary : undefined}
        role={expanded ? "region" : undefined}
        tabIndex={expanded ? 0 : undefined}
        aria-label={expanded ? t([`${item.title} analysis`, `${item.title} 创意分析`]) : undefined}
      >
        {hook && <p><b>{hookLabel}</b> {hook}</p>}
        {takeaway && <p><b>{t(["Adaptation", "可借鉴点"])}</b> {takeaway}</p>}
        {expanded && item.videoAnalysis && <dl className={styles.analysisDetails}>
          <dt>{t(["Shots", "镜头"])}</dt><dd>{t(item.videoAnalysis.shots)}</dd>
          <dt>{t(["Pacing", "节奏"])}</dt><dd>{t(item.videoAnalysis.pacing)}</dd>
          <dt>{t(["On-screen text", "画面字幕"])}</dt><dd>{t(item.videoAnalysis.captions)}</dd>
        </dl>}
        {expanded && sourceBreakdown && <section className={styles.sourceBreakdown}>
          <h3>{t(item.weekly ? ["Original script", "原剧本"] : ["Original ad script", "原广告剧本"])}</h3>
          <p>{t(sourceBreakdown.script)}</p>
          <h3>{t(item.weekly ? ["Original storyboard", "原分镜"] : ["Original ad storyboard", "原广告分镜"])}</h3>
          <ol>
            {sourceBreakdown.storyboard.map(scene => <li key={scene.time}>
              <strong>{scene.time}</strong>
              <p>{t(scene.visual)}</p>
              <p>{t(scene.copy)}</p>
            </li>)}
          </ol>
        </section>}
        {expanded && sheetAnalysis && <section className={styles.sourceBreakdown}>
          <h3>{t(["Source notes", "素材备注"])}</h3><p>{sheetAnalysis}</p>
        </section>}
      </div>
      {!sourceBreakdown && item.weekly && <p>{t(["Original analysis unavailable", "暂无原视频分析"])}</p>}
      {(expanded || clipped || item.videoAnalysis || sheetAnalysis) && <button type="button" className={styles.loadMore}
        aria-controls={id} aria-expanded={expanded}
        onClick={() => setExpanded(value => !value)}>
        {expanded ? <>{t(["Show less", "收起"])} <ChevronUp size={13} aria-hidden="true" /></>
          : <>{t(["Load more", "加载更多"])} <ChevronDown size={13} aria-hidden="true" /></>}
      </button>}
    </div>
  </div>;
}

function SearchTrendRows({ items, t }: { items: TrendItem[]; t: Translate }) {
  return <ul className={styles.searchList}>
    {items.map(item => {
      const analysis = item.searchAnalysis;
      const market = item.market === "GB" ? "UK" : item.market;
      const volume = item.metrics.find(metric => metric.label === "volume")?.value;
      return <li className={styles.searchRow} key={item.id}>
        <div className={styles.searchTerm}>
          <h3>{item.title}</h3>
          <p><span>{market}</span>{volume && <strong>{t([`${volume} searches`, `${volume} 次搜索`])}</strong>}</p>
        </div>
        {analysis ? <dl className={styles.searchAnalysis}>
          <div><dt>{t(["Possible connection", "可能的联系"])}</dt><dd>{t(analysis.connection)}</dd></div>
          <div><dt>{t(["Use in a script", "剧本用处"])}</dt><dd>{t(analysis.scriptUse)}</dd></div>
        </dl> : <p className={styles.searchStatus}>{analysis === null
          ? t(["AI Video found no clear script connection.", "AI Video 暂未发现明确的剧本联系。"])
          : t(["Awaiting AI Video analysis.", "等待 AI Video 分析。"])}</p>}
      </li>;
    })}
  </ul>;
}

function SearchTrendList({ items, t }: { items: TrendItem[]; t: Translate }) {
  const relevant = items.filter(item => item.searchAnalysis);
  const other = items.filter(item => !item.searchAnalysis);

  return <section className={styles.searchResults} aria-label={t(["Google search trends", "Google 搜索趋势"])}>
    <h2>{t(["Trends with script ideas", "可用于剧本的趋势"])} <span>{relevant.length}</span></h2>
    {relevant.length > 0 ? <SearchTrendRows items={relevant} t={t} /> : (
      <p className={styles.searchStatus}>{t(["No script ideas available for this market yet.", "当前市场暂无可用的剧本分析。"])}</p>
    )}
    {other.length > 0 && <details className={styles.otherSearchTrends}>
      <summary>
        {t(["Other search trends", "其他搜索趋势"])} <span>{other.length}</span>
        <ChevronDown size={16} aria-hidden="true" />
      </summary>
      <SearchTrendRows items={other} t={t} />
    </details>}
  </section>;
}

export function TrendReferences({ customer, canManage, t }: { customer: boolean; canManage: boolean; t: Translate }) {
  const cacheKey = `script-lab:biceek:trends:v3:${customer ? "public" : "internal"}`;
  const cached = useGeneratorStorage(cacheKey);
  let feed = emptyTrendFeed;
  if (cached) {
    try { feed = JSON.parse(cached) as TrendFeed; } catch {}
  }
  const [loading, setLoading] = useState(true);
  const [source, setSource] = useState<TrendSource>("tiktok");
  const [market, setMarket] = useState("");
  const [addingTopic, setAddingTopic] = useState(false);
  const [newTopic, setNewTopic] = useState("");
  const [topicStatus, setTopicStatus] = useState<"saving" | "invalid" | "error" | "saved" | null>(null);
  const [activeTopic, setActiveTopic] = useState("bikecommuting");
  const [savedTopic, setSavedTopic] = useState<string | null>(null);
  const [collectionStatus, setCollectionStatus] = useState<"submitting" | "queued" | "running" | "done" | "failed" | null>(null);
  const [deletingTopic, setDeletingTopic] = useState<string | null>(null);
  const [deleteFailed, setDeleteFailed] = useState(false);
  const [feedRefresh, setFeedRefresh] = useState(0);
  const [loginPrompt, setLoginPrompt] = useState(0);
  const topicCacheKey = `script-lab:biceek:instagram-topics:${customer ? "public" : "internal"}`;
  const topicEndpoint = customer ? "/script-lab/instagram-topics" : "/ai-tools/script-lab/instagram-topics";
  const cachedTopics = useGeneratorStorage(topicCacheKey);
  let topics: string[] = ["bikecommuting"];
  if (cachedTopics) {
    try { topics = JSON.parse(cachedTopics) as string[]; } catch {}
  }
  const useTopicFilter = source === "instagram";
  const visibleTopic = topics.includes(activeTopic) ? activeTopic : topics[0];

  useEffect(() => {
    const controller = new AbortController();
    void fetch(topicEndpoint, { signal: controller.signal })
      .then(async response => {
        if (response.ok) writeGeneratorStorage(topicCacheKey, JSON.stringify((await response.json()).topics));
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [topicCacheKey, topicEndpoint]);

  async function addTopic() {
    setTopicStatus("saving");
    try {
      const response = await fetch(topicEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hashtag: newTopic }),
      });
      if (!response.ok) {
        setTopicStatus(response.status === 400 ? "invalid" : "error");
        return;
      }
      const result = await response.json() as { topics: string[]; hashtag: string };
      writeGeneratorStorage(topicCacheKey, JSON.stringify(result.topics));
      setNewTopic("");
      setAddingTopic(false);
      setActiveTopic(result.hashtag);
      setSavedTopic(result.hashtag);
      setCollectionStatus(null);
      setTopicStatus("saved");
    } catch {
      setTopicStatus("error");
    }
  }
  async function collectTopic() {
    if (!savedTopic) return;
    setCollectionStatus("submitting");
    try {
      const response = await fetch(topicEndpoint, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hashtag: savedTopic }),
      });
      setCollectionStatus(response.ok ? "queued" : "failed");
    } catch {
      setCollectionStatus("failed");
    }
  }

  async function deleteTopic(tag: string) {
    setDeletingTopic(tag);
    setDeleteFailed(false);
    try {
      const response = await fetch(topicEndpoint, {
        method: "DELETE", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hashtag: tag }),
      });
      if (!response.ok) throw new Error("delete_failed");
      writeGeneratorStorage(topicCacheKey, JSON.stringify((await response.json()).topics));
      if (tag === savedTopic) {
        setSavedTopic(null);
        setTopicStatus(null);
        setCollectionStatus(null);
      }
      setFeedRefresh(value => value + 1);
    } catch {
      setDeleteFailed(true);
    } finally {
      setDeletingTopic(null);
    }
  }

  useEffect(() => {
    if (!savedTopic || (collectionStatus !== "queued" && collectionStatus !== "running")) return;
    const controller = new AbortController();
    const interval = window.setInterval(async () => {
      try {
        const response = await fetch(`${topicEndpoint}?hashtag=${encodeURIComponent(savedTopic)}`,
          { signal: controller.signal });
        if (!response.ok) {
          if (response.status === 404) setCollectionStatus("failed");
          return;
        }
        const { status } = await response.json();
        if (status) setCollectionStatus(status);
        if (status === "done") setFeedRefresh(value => value + 1);
      } catch {}
    }, 3000);
    return () => { window.clearInterval(interval); controller.abort(); };
  }, [savedTopic, collectionStatus, topicEndpoint]);

  useEffect(() => {
    const controller = new AbortController();
    void fetch(customer ? "/script-lab/trend-feed" : "/api/script-lab/trends?workspace=internal", { signal: controller.signal })
      .then(async response => {
        if (!response.ok) return;
        const next = await response.json() as TrendFeed;
        writeGeneratorStorage(cacheKey, JSON.stringify(next));
      })
      .catch(() => undefined)
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [cacheKey, customer, feedRefresh]);

  const labels = {
    tiktok: t(["Popular videos", "热门视频"]),
    instagram: `Instagram · ${t(["Hashtags", "话题库"])}`,
    google: t(["Google Trends · Last 24h", "Google Trends · 近 24 小时"]),
  };
  const items = feed.items.filter(item => item.source === source && isPublishableTrend(item) &&
    (useTopicFilter ? item.hashtag === `#${visibleTopic}` : source === "tiktok" || !market || item.market === market));

  return <div className={styles.feed}>
    {customer && loginPrompt > 0 && <div hidden><CustomerAccount key={loginPrompt} email={null} autoOpen returnTo="/script-lab/trends" /></div>}
    <nav className={`${candidateStyles.scriptBatchList} ${styles.sourceTabs}`} aria-label={t(["Source", "来源"])}>
        {trendSources.map(key => <button type="button" key={key} aria-pressed={source === key}
          title={key === "instagram" ? t(["Last 7 days first, expanding to 30 days when needed", "优先近 7 天，素材不足时扩大到近 30 天"]) : undefined}
          onClick={() => setSource(key)}><strong>{labels[key]}</strong></button>)}
    </nav>
    <Card className={`${candidateStyles.panel} ${candidateStyles.candidateTabPanel}`}>
      {source !== "tiktok" && <div className={styles.selects}>
        {useTopicFilter ? <>
          {topics.map(tag => <span className={styles.topicTag} key={tag}>
            <button type="button" className={styles.topicSelect} aria-pressed={visibleTopic === tag}
              onClick={() => setActiveTopic(tag)}>#{tag}</button>
            <button type="button" className={styles.deleteTopic} disabled={deletingTopic !== null}
              aria-label={t([`Delete #${tag}`, `删除 #${tag}`])} onClick={() => canManage ? void deleteTopic(tag) : setLoginPrompt(current => current + 1)}>
              <X size={11} aria-hidden="true" />
            </button>
          </span>)}
          {deleteFailed && <span role="status">{t(["Could not delete the hashtag.", "暂时无法删除话题。"])}</span>}
          <button type="button" className={styles.addTopic} aria-label={t(["Add hashtag", "新增话题"])}
            aria-expanded={addingTopic} onClick={() => { if (!canManage) { setLoginPrompt(current => current + 1); return; } setAddingTopic(!addingTopic); setTopicStatus(null); }}>
            <Plus size={16} aria-hidden="true" />
          </button>
          {addingTopic && <form className={styles.topicForm} onSubmit={event => { event.preventDefault(); void addTopic(); }}>
            <input aria-label={t(["New hashtag", "新话题"])} placeholder="#bikecommuting" value={newTopic}
              onChange={event => setNewTopic(event.target.value)} required maxLength={101} />
            <button type="submit" disabled={topicStatus === "saving"}>{t(["Add", "添加"])}</button>
          </form>}
          {topicStatus === "invalid" && <span role="status">{t(["Enter a single hashtag without spaces.", "请输入一个不含空格的话题。"])}</span>}
          {topicStatus === "error" && <span role="status">{t(["Could not save this hashtag.", "暂时无法保存话题。"])}</span>}
          {topicStatus === "saved" && <span className={styles.topicForm}>
            <span role="status">{collectionStatus === "submitting" || collectionStatus === "queued" ? t(["Collection queued.", "采集已排队。"])
              : collectionStatus === "running" ? t(["Collecting…", "正在采集…"])
              : collectionStatus === "done" ? t(["Collection complete.", "采集完成。"])
              : collectionStatus === "failed" ? t(["Collection failed.", "采集失败。"])
              : t(["Saved for the next daily refresh.", "已保存，将在下次每日任务中采集。"])}</span>
            <button type="button" disabled={collectionStatus === "submitting" || collectionStatus === "queued" || collectionStatus === "running"}
              onClick={() => void collectTopic()}>{t(["Collect now", "立即采集"])}</button>
          </span>}
        </> : <label>{t(["Market", "目标市场"])} <select value={market} onChange={event => setMarket(event.target.value)}>
          <option value="">{t(["All markets", "全部市场"])}</option>
          {trendMarkets.map(code => <option key={code} value={code}>{t(marketNames[code])} ({code === "GB" ? "UK" : code})</option>)}
        </select></label>}
      </div>}
    {!items.length && <p className={styles.empty} role="status">{loading ? t(["Loading references…", "正在读取创意素材…"]) :
      source === "instagram" && !feed.instagramHours ? t(["No verified Instagram references yet. The feed checks 7 days first, then up to 30 days.", "暂时没有已核实的 Instagram 素材。话题库优先取近 7 天，素材不足时扩大到近 30 天。"])
        : t(["No references match these filters.", "没有符合当前筛选的素材。"])}</p>}
    {source === "google" ? <SearchTrendList items={items} t={t} /> : <div className={styles.grid}>
      {items.map(item => {
        if (item.weekly) return <WeeklyVideo key={item.id} item={{ ...item, weekly: item.weekly }} t={t} />;
        const metrics = item.kind === "ad" ? ["likes", "ctr", "budget"].map(label => ({
          label, value: item.metrics.find(metric => metric.label === label)?.value ?? t(["Unavailable", "暂无数据"]),
        })) : item.kind !== "search" && item.publishedAt && item.metrics.length < 3
          ? [...item.metrics, { label: "date", value: item.publishedAt.slice(0, 10) }] : item.metrics;
        return <Card key={item.id} className={styles.card}>
          <div className={styles.media}>
            <Preview item={item} customer={customer} t={t} />
            <div className={styles.badges}><span>{names[item.source]}{item.market ? ` · ${item.market === "GB" ? "UK" : item.market}` : ""}</span>{useTopicFilter && item.hashtag && <span>{item.hashtag}</span>}<span title={item.hashtag}>{t([
              item.coverageHours === 24 ? "Last 24h" : `Last ${item.coverageHours / 24} days`,
              item.coverageHours === 24 ? "近 24 小时" : `近 ${item.coverageHours / 24} 天`,
            ])}</span></div>
          </div>
          <dl className={styles.metrics}>
            {metrics.slice(0, 3).map(metric => <div key={metric.label}>
              <dt>{t(metricLabels[metric.label] ?? metricNames.date)}</dt><dd>{metric.value}</dd>
            </div>)}
          </dl>
          <CreativeSummary item={item} t={t} />
          <div className={styles.actions}>
            {item.kind !== "ad" && <a href={item.url} target="_blank" rel="noreferrer">{t(["View post", "查看原帖"])} <ExternalLink size={13} /></a>}
          </div>
        </Card>;
      })}
    </div>}
    </Card>
  </div>;
}
