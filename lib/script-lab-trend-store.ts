import "server-only";

import { queryScriptLab, queryScriptLabFor } from "./script-lab-store";
import { type TrendFeed, type TrendItem } from "./script-lab-trends";

const hour = 3_600_000;
const instagramMinimum = 6;

function searchVolume(item: TrendItem): number {
  const value = item.metrics.find(metric => metric.label === "volume")?.value;
  const match = String(value ?? "").trim().replaceAll(",", "").match(/^(\d+(?:\.\d+)?)\s*([KM])?\+?$/i);
  if (!match) return -1;
  const unit = match[2]?.toUpperCase();
  return Number(match[1]) * (unit === "M" ? 1_000_000 : unit === "K" ? 1_000 : 1);
}

export async function loadTrendFeed(internal = false): Promise<TrendFeed> {
  const rows = await queryScriptLab<{ item: TrendItem; checked_at: string }>(
    "SELECT item, checked_at FROM script_lab.trend_references WHERE expires_at > now() ORDER BY checked_at DESC, id LIMIT 500",
    [], 18000,
  );
  if (internal) {
    const shared = rows.filter(row => row.item.source !== "instagram");
    rows.splice(0, rows.length, ...shared, ...await queryScriptLabFor<{ item: TrendItem; checked_at: string }>("internal",
      "SELECT item, checked_at FROM script_lab.trend_references t WHERE expires_at > now() AND t.item->>'source' = 'instagram' AND EXISTS (SELECT 1 FROM script_lab.instagram_topics h WHERE t.item->>'hashtag' = '#' || h.hashtag) ORDER BY checked_at DESC, id LIMIT 500",
    ));
  }
  const now = Date.now();
  const recent = (item: TrendItem, hours: number) => {
    const published = Date.parse(item.publishedAt ?? "");
    return published <= now && published >= now - hours * hour;
  };
  const latestAds = new Map<string, typeof rows[number]>();
  const adMarket = (item: TrendItem) => item.source === "tiktok" && item.kind === "ad" && item.coverageHours === 168 ? item.market : null;
  for (const row of rows) {
    const market = adMarket(row.item);
    if (market && !latestAds.has(market)) latestAds.set(market, row);
  }
  const activeRows = rows.filter(row => {
    const market = adMarket(row.item);
    const latest = market ? latestAds.get(market) : undefined;
    return latest?.item.collectionMode !== "guest" || (row.item.collectionMode === "guest" && Number(new Date(row.checked_at)) === Number(new Date(latest.checked_at)));
  });
  const items = activeRows.map(({ item, checked_at }) => item.kind === "ad"
    ? { ...item, observedAt: new Date(checked_at).toISOString().slice(0, 10) }
    : item);
  const instagramByTopic = new Map<string, TrendItem[]>();
  for (const item of items) {
    if (item.source !== "instagram" || !recent(item, 720)) continue;
    const topic = item.hashtag ?? "#bikecommuting";
    const group = instagramByTopic.get(topic);
    if (group) group.push(item);
    else instagramByTopic.set(topic, [item]);
  }
  const instagram = [...instagramByTopic.values()].flatMap(topicItems => {
    const weekly = topicItems.filter(item => recent(item, 168));
    const useMonthly = weekly.length < instagramMinimum;
    return (useMonthly ? topicItems : weekly).map(item => ({ ...item, coverageHours: useMonthly ? 720 : 168 }));
  });
  const instagramHours = instagram.some(item => item.coverageHours === 720) ? 720 : instagram.length ? 168 : null;
  return {
    items: [
      ...items.filter(item => item.source === "tiktok" && (item.kind === "ad" ? item.coverageHours === 168 : recent(item, 168)))
        .sort((first, second) => (first.rank ?? 0) - (second.rank ?? 0)),
      ...instagram,
      ...items.filter(item => item.source === "google" && recent(item, 24))
        .sort((first, second) => Number(Boolean(second.searchAnalysis)) - Number(Boolean(first.searchAnalysis))
          || searchVolume(second) - searchVolume(first)
          || Date.parse(second.publishedAt!) - Date.parse(first.publishedAt!)),
    ],
    instagramHours,
    updatedAt: rows[0]?.checked_at ?? null,
  };
}

export async function loadTrendReference(id: string) {
  const feed = await loadTrendFeed();
  const item = feed.items.find(entry => entry.id === id);
  if (!item?.hook || !item.takeaway) return undefined;
  return { title: item.title, source: item.source, url: item.url, hook: item.hook, takeaway: item.takeaway };
}
