#!/usr/bin/env python3
"""Read public counters and original covers for the weekly video feed."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
import os
from tempfile import NamedTemporaryFile
import re
import runpy
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import Request, build_opener, urlopen

ROOT = Path(__file__).resolve().parent
COMMON = runpy.run_path(str(ROOT / "analyze-video-example.py"))
db = COMMON["database"]
sql_text = COMMON["sql_text"]


COVER_DIR = Path(os.environ.get("SCRIPT_LAB_WEEKLY_COVER_DIR") or Path.home() / ".local/share/script-lab/weekly-covers")
MAX_COVER_BYTES = 5_000_000


def allowed_cover(url, platform):
    if not isinstance(url, str):
        return False
    hosts = (".cdninstagram.com", ".fbcdn.net") if platform == "instagram" else (
        ".tiktokcdn.com", ".tiktokcdn-us.com", ".tiktokcdn-eu.com")
    try:
        image = urlsplit(url)
        return (image.scheme == "https" and image.username is None and image.password is None
                and image.port is None and (image.hostname or "").endswith(hosts))
    except ValueError:
        return False


def save_cover(url, source):
    if not allowed_cover(url, source["platform"]):
        raise ValueError("Unsupported cover URL")
    request = Request(url, headers={
        "User-Agent": "Mozilla/5.0", "Accept": "image/jpeg,image/png,image/webp",
        "Referer": "https://www.instagram.com/" if source["platform"] == "instagram" else "https://www.tiktok.com/",
    })
    with build_opener(COMMON["NoMediaRedirect"]).open(request, timeout=12) as response:
        data = response.read(MAX_COVER_BYTES + 1)
    if not 12 <= len(data) <= MAX_COVER_BYTES or not (
        data.startswith((b"\xff\xd8\xff", b"\x89PNG\r\n\x1a\n"))
        or (data.startswith(b"RIFF") and data[8:12] == b"WEBP")
    ):
        raise ValueError("Invalid cover image")
    filename = sha256(data).hexdigest()
    COVER_DIR.mkdir(parents=True, exist_ok=True, mode=0o700)
    target = COVER_DIR / filename
    if not target.is_file():
        with NamedTemporaryFile(dir=COVER_DIR, delete=False) as temporary:
            try:
                temporary.write(data)
                temporary.close()
                os.replace(temporary.name, target)
            finally:
                Path(temporary.name).unlink(missing_ok=True)
    return f"/script-lab/trend-media/cover-{filename}"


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
        covers = [node.get("display_url")]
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
        video = node.get("video") or {}
        media = video.get("playAddr")
        covers = [video.get("cover"), video.get("originCover")]
    covers = list(dict.fromkeys(url for url in covers if allowed_cover(url, platform)))
    return {"metrics": [{"label": label, "value": str(value)} for label, value in counters.items()
                        if (isinstance(value, int) and not isinstance(value, bool) and value >= 0)
                        or (isinstance(value, str) and value.isascii() and value.isdecimal())], "media": media, "covers": covers}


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
        try:
            post = read_public_post(source)
        except (OSError, ValueError, KeyError, TypeError) as exc:
            print(f"{item['id']}: public post unavailable ({type(exc).__name__})", flush=True)
            post = {}
        counters = post.get("metrics", [])
        updates = {"metrics": counters} if counters else {}
        for url in dict.fromkeys([*post.get("covers", []), item.get("cover")]):
            if not allowed_cover(url, source["platform"]):
                continue
            try:
                updates["cover"] = save_cover(url, source)
                break
            except (OSError, ValueError) as exc:
                print(f"{item['id']}: cover download failed ({type(exc).__name__})", flush=True)
        if updates:
            db(f"""
                WITH updated AS (
                  UPDATE script_lab.trend_references SET item=item || {sql_text(json.dumps(updates))}::jsonb
                    || CASE WHEN {str(bool(counters)).lower()}
                         THEN jsonb_build_object('metricsObservedAt', now()) ELSE '{{}}'::jsonb END
                  WHERE id={sql_text(item['id'])} AND item->>'url'={sql_text(item['url'])}
                  RETURNING id
                ) SELECT to_json(count(*)) FROM updated;
            """)
        print(f"{item['id']}: {', '.join(count['label'] for count in counters) or 'no public counters'}"
              f"; cover {'saved locally' if updates.get('cover') else 'unchanged'}", flush=True)
    except (OSError, ValueError, KeyError, TypeError) as exc:
        print(f"{item['id']}: public counters unavailable ({type(exc).__name__})", flush=True)


if __name__ == "__main__":
    rows = db("SELECT item FROM script_lab.trend_references WHERE id LIKE 'viral-format:%' AND expires_at>now() ORDER BY id;")
    with ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(refresh, rows))
