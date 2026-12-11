import { getVideoActor } from "@/lib/script-lab-video-actor";
import { loadTrendFeed } from "@/lib/script-lab-trend-store";

export async function GET(request: Request) {
  try {
    const internal = new URL(request.url).searchParams.get("workspace") === "internal";
    if (internal && !await getVideoActor("internal", request.headers.get("host") ?? "")) {
      return Response.json({ error: "forbidden" }, { status: 403 });
    }
    return Response.json(await loadTrendFeed(internal), { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return Response.json({ error: "trend_feed_unavailable" }, { status: 503 });
  }
}
