#!/usr/bin/env python3
"""Read public counters for exact post IDs in the weekly video feed."""
from concurrent.futures import ThreadPoolExecutor
import json
import re
import runpy
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent
COMMON = runpy.run_path(str(ROOT / "analyze-video-example.py"))
db = COMMON["database"]
sql_text = COMMON["sql_text"]


def parse_post(html, platform, post_id):
    if platform == "instagram":
        marker = re.search(r'"contextJSON"\s*:\s*', html)
        if not marker:
            return {}
        value, _ = json.JSONDecoder().raw_decode(html[marker.end():])
        node = json.loads(value)["gql_data"]["shortcode_media"]
        if node.get("shortcode") != post_id or not node.get("is_video"):
            return {}
        counters = {
            "views": node.get("video_view_count"),
            "likes": (node.get("edge_liked_by") or {}).get("count"),
            "comments": (node.get("edge_media_to_comment") or {}).get("count"),
        }
        media = node.get("video_url")
    else:
        script = re.search(r'<script[^>]*id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>(.*?)</script>', html, re.S)
        if not script:
            return {}
        node = json.loads(script[1])["__DEFAULT_SCOPE__"]["webapp.video-detail"]["itemInfo"]["itemStruct"]
        if str(node.get("id")) != post_id:
            return {}
        stats = node.get("statsV2") or node.get("stats") or {}
        counters = {label: stats.get(field) for label, field in
                    (("views", "playCount"), ("likes", "diggCount"), ("comments", "commentCount"), ("shares", "shareCount"))}
        media = (node.get("video") or {}).get("playAddr")
    return {"metrics": [{"label": label, "value": str(value)} for label, value in counters.items()
                        if (isinstance(value, int) and not isinstance(value, bool) and value >= 0)
                        or (isinstance(value, str) and value.isascii() and value.isdecimal())], "media": media}


def read_public_post(source):
    url = source["url"]
    if source["platform"] == "instagram":
        parts = urlsplit(url)
        url = parts._replace(path=parts.path.rstrip("/") + "/embed/", query="", fragment="").geturl()
    with urlopen(Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=16) as response:
        data = response.read(3_000_001)
    if len(data) > 3_000_000:
        raise ValueError("Unexpected public page size")
    return parse_post(data.decode("utf-8"), source["platform"], source["id"])


def refresh(item):
    try:
        source = COMMON["source_from_url"](item["url"])
        if item["id"] != f"viral-format:{source['key']}":
            raise ValueError("Unexpected source ID")
        counters = read_public_post(source).get("metrics", [])
        if counters:
            db(f"""
                WITH updated AS (
                  UPDATE script_lab.trend_references SET item=item || jsonb_build_object(
                    'metrics', {sql_text(json.dumps(counters))}::jsonb, 'metricsObservedAt', now())
                  WHERE id={sql_text(item['id'])} AND item->>'url'={sql_text(item['url'])}
                  RETURNING id
                ) SELECT to_json(count(*)) FROM updated;
            """)
        print(f"{item['id']}: {', '.join(count['label'] for count in counters) or 'no public counters'}", flush=True)
    except (OSError, ValueError, KeyError, TypeError) as exc:
        print(f"{item['id']}: public counters unavailable ({type(exc).__name__})", flush=True)


if __name__ == "__main__":
    rows = db("SELECT item FROM script_lab.trend_references WHERE id LIKE 'viral-format:%' AND expires_at>now() ORDER BY id;")
    with ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(refresh, rows))
