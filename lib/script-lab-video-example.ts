import type { LocalizedText } from "./script-lab-project";
import type { CombinationElement } from "./script-lab-sample-batch";

export const googleVideoExampleBatch = "biceek-google-video";

export type VideoExamplePlatform = "youtube" | "tiktok" | "tiktok-top-ad" | "instagram";
export type VideoExampleSource = { key: string; platform: VideoExamplePlatform; id: string; url: string };

export function parseVideoExampleLink(input: string): VideoExampleSource | null {
  try {
    const url = new URL(input.trim());
    if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
    const path = url.pathname.replace(/\/$/, "");
    const parts = path.split("/").slice(1);
    const [kind, value] = parts;
    let id: string | null = null;
    if (url.hostname === "youtu.be" && parts.length === 1) id = kind;
    if (["www.youtube.com", "youtube.com", "m.youtube.com"].includes(url.hostname)) {
      if (kind === "watch" && parts.length === 1) id = url.searchParams.get("v");
      if (["shorts", "embed", "live"].includes(kind) && parts.length === 2) id = value;
    }
    if (id && /^[A-Za-z0-9_-]{11}$/.test(id)) {
      return { key: id, platform: "youtube", id, url: `https://www.youtube.com/watch?v=${id}` };
    }
    if (["www.tiktok.com", "tiktok.com", "m.tiktok.com"].includes(url.hostname)) {
      const post = path.match(/^\/@([A-Za-z0-9_.]{1,48})\/video\/(\d{15,24})$/);
      if (post) return { key: `tiktok:${post[2]}`, platform: "tiktok", id: post[2], url: `https://www.tiktok.com${path}` };
    }
    if (url.hostname === "ads.tiktok.com") {
      const ad = path.match(/^\/business\/creativecenter\/(?:inspiration\/)?topads\/(\d{15,24})(?:\/(?:pc|pad)\/[a-z-]{2,10})?$/);
      if (ad) {
        const target = new URL(`https://ads.tiktok.com/business/creativecenter/topads/${ad[1]}/pc/en`);
        const market = url.searchParams.get("countryCode");
        const period = url.searchParams.get("period");
        if (market && /^[A-Z]{2}$/.test(market)) target.searchParams.set("countryCode", market);
        if (period && /^(7|30|180)$/.test(period)) target.searchParams.set("period", period);
        return { key: `tiktok-top-ad:${ad[1]}`, platform: "tiktok-top-ad", id: ad[1], url: target.toString() };
      }
    }
    if (["www.instagram.com", "instagram.com"].includes(url.hostname)) {
      const post = path.match(/^\/(reel|reels|p)\/([A-Za-z0-9_-]{5,24})$/);
      if (post) return { key: `instagram:${post[2]}`, platform: "instagram", id: post[2],
        url: `https://www.instagram.com/${post[1] === "p" ? "p" : "reel"}/${post[2]}/` };
    }
    return null;
  } catch {
    return null;
  }
}

export function tiktokShortLink(input: string) {
  try {
    const url = new URL(input.trim());
    if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
    const shortHost = ["vm.tiktok.com", "vt.tiktok.com"].includes(url.hostname);
    if (shortHost ? /^\/[a-z0-9]{4,30}\/?$/i.test(url.pathname)
      : ["www.tiktok.com", "tiktok.com"].includes(url.hostname) && /^\/t\/[a-z0-9]{4,30}\/?$/i.test(url.pathname)) {
      return url.origin + url.pathname;
    }
    return null;
  } catch {
    return null;
  }
}

export type VideoExample = {
  youtubeId?: string;
  source?: VideoExampleSource;
  mediaUrl?: string;
  platformMetrics?: { label: string; value: string }[];
  platformMetricsObservedAt?: string | null;
  platformMetricsMarket?: string | null;
  title: LocalizedText;
  analysisStatus?: "queued" | "running" | "completed" | "failed";
  analysisError?: "youtube_login_required" | "video_unavailable" | "analysis_failed" | null;
  performance: {
    start: string;
    end: string;
    currency?: string;
    impressions: number | null;
    spend: number | null;
    purchases: number | null;
    purchaseValue: number | null;
  } | null;
  analysis?: {
    basis?: LocalizedText;
    combination: { dimension: LocalizedText; value: LocalizedText }[];
    matchedVariables?: (CombinationElement & { evidence: LocalizedText })[];
    hook: LocalizedText;
    script: LocalizedText;
    storyboard: { time: string; visual: LocalizedText; copy: LocalizedText }[];
    rationale: LocalizedText;
  };
};

export function videoExampleUrlInMessage(message: string) {
  return (message.match(/https?:\/\/[^\s<>"，。！？、]+/gi) ?? [])
    .map(url => url.replace(/[).,;!?\]}]+$/, ""))
    .find(url => Boolean(parseVideoExampleLink(url) || tiktokShortLink(url)));
}
