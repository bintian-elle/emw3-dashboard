import { type NextRequest } from "next/server";
import { isLocalScriptLabHost } from "@/lib/script-lab-host";
import { queryScriptLabFor } from "@/lib/script-lab-store";
import { getVideoActor } from "@/lib/script-lab-video-actor";

export function instagramTopicHandlers(visibility: "public" | "internal") {
  function reply(body: unknown, status = 200) {
    return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
  }

  async function topics() {
    const rows = await queryScriptLabFor<{ hashtag: string }>(visibility,
      "SELECT hashtag FROM script_lab.instagram_topics ORDER BY created_at, hashtag");
    return rows.map(row => row.hashtag);
  }

  async function GET(request: NextRequest) {
    const hashtag = request.nextUrl.searchParams.get("hashtag");
    if (hashtag) return collectionStatus(hashtag);
    try {
      return reply({ topics: await topics() });
    } catch {
      return reply({ error: "unavailable" }, 503);
    }
  }

  async function POST(request: NextRequest) {
    const hashtag = await writableHashtag(request);
    if (hashtag instanceof Response) return hashtag;
    try {
      await queryScriptLabFor(visibility, `INSERT INTO script_lab.instagram_topics (hashtag)
        VALUES ($1) ON CONFLICT DO NOTHING RETURNING hashtag`, [hashtag]);
      return reply({ topics: await topics(), hashtag });
    } catch {
      return reply({ error: "unavailable" }, 503);
    }
  }

  async function PATCH(request: NextRequest) {
    const hashtag = await writableHashtag(request);
    if (hashtag instanceof Response) return hashtag;
    try {
      const [row] = await queryScriptLabFor<{ collection_status: string }>(visibility, `UPDATE script_lab.instagram_topics
        SET collection_requested_at = now(), collection_status = 'queued'
        WHERE hashtag = $1 AND (collection_status IS NULL OR collection_status IN ('done', 'failed')
          OR collection_requested_at < now() - interval '5 minutes')
        RETURNING collection_status`, [hashtag]);
      if (row) return reply({ status: row.collection_status }, 202);
      return collectionStatus(hashtag);
    } catch {
      return reply({ error: "unavailable" }, 503);
    }
  }

  async function writableHashtag(request: NextRequest) {
    const host = request.headers.get("host") ?? "";
    if (request.headers.get("origin") !== `${isLocalScriptLabHost(host) ? "http" : "https"}://${host}` ||
        !await getVideoActor(visibility, host)) return reply({ error: "forbidden" }, 403);
    const body = await request.json().catch(() => null);
    const hashtag = typeof body?.hashtag === "string" ? body.hashtag.trim().replace(/^#/, "").toLowerCase() : "";
    return /^[\p{L}\p{M}\p{N}_]{1,100}$/u.test(hashtag) ? hashtag : reply({ error: "invalid_hashtag" }, 400);
  }

  async function collectionStatus(hashtag: string) {
    try {
      const [row] = await queryScriptLabFor<{ collection_status: string | null }>(visibility,
        "SELECT collection_status FROM script_lab.instagram_topics WHERE hashtag = $1", [hashtag]);
      return row ? reply({ status: row.collection_status }) : reply({ error: "not_found" }, 404);
    } catch {
      return reply({ error: "unavailable" }, 503);
    }
  }

  async function DELETE(request: NextRequest) {
    const hashtag = await writableHashtag(request);
    if (hashtag instanceof Response) return hashtag;
    try {
      await queryScriptLabFor(visibility, `DELETE FROM script_lab.instagram_topics WHERE hashtag = $1 RETURNING hashtag`, [hashtag]);
      return reply({ topics: await topics() });
    } catch {
      return reply({ error: "unavailable" }, 503);
    }
  }

  return { GET, POST, PATCH, DELETE };
}
