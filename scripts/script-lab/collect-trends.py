#!/usr/bin/env python3
"""Collect public references on EC2 into the shared Script Lab database."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
import json
from pathlib import Path
import subprocess
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

from instagram_engagement import INSTAGRAM_WEEKLY_TARGET, instagram_qualified

MARKETS = ("GB", "US", "DE", "NL", "FR", "CH", "ES", "IT")
INSTAGRAM_CONFIG = Path.home() / "work/anc-data-tools/.local/secrets/instagram/biceek-anc.json"

INSTAGRAM_TREND_AUTH = Path.home() / "work/anc-data-tools/.local/secrets/meta-ads/biceek-anc.json"

def read(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=12) as response:
        return response.read(2_000_000).decode()

def google(market):
    url = f"https://trends.google.com/trending/rss?geo={market}"
    now = datetime.now(timezone.utc)
    items = []
    for entry in ET.fromstring(read(url)).findall("./channel/item"):
        title = entry.findtext("title")
        date = parsedate_to_datetime(entry.findtext("pubDate"))
        if not title or not now - timedelta(hours=24) <= date <= now:
            continue
        fields = {child.tag.split("}")[-1]: child.text for child in entry}
        items.append(dict(id=f"google:{market}:{title}", source="google", kind="search", title=title,
            url=f"https://trends.google.com/trending?geo={market}", market=market, publishedAt=date.isoformat(),
            coverageHours=24, metrics=[dict(label="volume", value=fields["approx_traffic"])] if fields.get("approx_traffic") else []))
    return items

def instagram(tag):
    config = json.loads(INSTAGRAM_CONFIG.read_text())
    account = config["instagram_account_id"]
    auth = json.loads(INSTAGRAM_TREND_AUTH.read_text())
    headers = {"Authorization": "Bearer " + auth["access_token"], "Accept": "application/json"}
    def graph(path, params):
        url = f"https://graph.facebook.com/v26.0/{path}?{urllib.parse.urlencode(params)}"
        request = urllib.request.Request(url, headers=headers)
        with urllib.request.urlopen(request, timeout=12) as response:
            return json.loads(response.read(1_000_000))["data"]

    matches = graph("ig_hashtag_search", {"user_id": account, "q": tag})
    if not matches:
        return []
    hashtag_id = matches[0]["id"]
    params = {"user_id": account, "limit": 30,
              "fields": "id,caption,media_type,media_url,permalink,timestamp,like_count,comments_count"}
    items = {}

    def merge(posts):
        for post in posts:
            if post.get("media_type") != "VIDEO" or not post.get("timestamp") or not post.get("permalink"):
                continue
            date = datetime.fromisoformat(post["timestamp"])
            now = datetime.now(timezone.utc)
            if not now - timedelta(days=30) <= date <= now:
                continue
            post_id = f"instagram:{post['id']}"
            caption = (post.get("caption") or "").splitlines()
            previous = items.get(post_id, {})
            counts = {metric["label"]: metric["value"] for metric in previous.get("metrics", [])}
            for label, field in (("likes", "like_count"), ("comments", "comments_count")):
                if isinstance(post.get(field), int) and post[field] >= 0:
                    counts[label] = f"{post[field]:,}"
            items[post_id] = dict(id=post_id, source="instagram", kind="video",
                title=caption[0][:180] if caption else f"#{tag}", url=post["permalink"], market=None,
                publishedAt=post["timestamp"], coverageHours=168, hashtag=f"#{tag}",
                video=post.get("media_url") or previous.get("video"),
                metrics=[dict(label=label, value=value) for label, value in counts.items()])

    merge(graph(f"{hashtag_id}/recent_media", params))
    recent_ids = {item["id"] for item in items.values() if instagram_qualified(item)}
    if len(recent_ids) < INSTAGRAM_WEEKLY_TARGET:
        try:
            merge(graph(f"{hashtag_id}/top_media", params))
        except urllib.error.HTTPError as error:
            print("Instagram top_media unavailable:", error.code, flush=True)
    print("Instagram qualifying candidates:", sum(instagram_qualified(item) for item in items.values()), flush=True)
    return list(items.values())

def save(items, database="emw3_script_lab"):
    lines = []
    for item in items:
        payload = json.dumps(item, ensure_ascii=False).encode().hex()
        hours = 720 if item["source"] == "instagram" else item["coverageHours"]
        expiry = "now()" if item["source"] == "instagram" and not instagram_qualified(item) else (
            f"(value->>'publishedAt')::timestamptz + interval '{hours} hours'"
        )
        topic_lock = """WHERE EXISTS (
            SELECT 1 FROM script_lab.instagram_topics
            WHERE '#' || hashtag = value->>'hashtag' FOR KEY SHARE
        )""" if item["source"] == "instagram" else ""
        lines.append(f"""INSERT INTO script_lab.trend_references (id,item,expires_at)
        SELECT value->>'id', value, {expiry}
        FROM (SELECT convert_from(decode('{payload}','hex'),'UTF8')::jsonb AS value) AS input
        {topic_lock}
        ON CONFLICT (id) DO UPDATE SET item=CASE
          WHEN excluded.item->>'source'='google'
            AND trend_references.item->>'publishedAt'=excluded.item->>'publishedAt'
            AND trend_references.item ? 'searchAnalysis'
          THEN excluded.item || jsonb_build_object('searchAnalysis',trend_references.item->'searchAnalysis')
          WHEN excluded.item->>'source'='instagram' AND trend_references.item->>'analysisBasis'='video'
          THEN excluded.item || jsonb_build_object(
            'analysisBasis', 'video', 'hook', trend_references.item->'hook',
            'takeaway', trend_references.item->'takeaway', 'evidence', trend_references.item->'evidence',
            'videoAnalysis', trend_references.item->'videoAnalysis')
          ELSE excluded.item END, expires_at=excluded.expires_at, checked_at=now();""")
    if lines:
        subprocess.run(["psql", "-X", "-q", "-v", "ON_ERROR_STOP=1", "-d", database],
            input="BEGIN;\n" + "\n".join(lines) + "\nCOMMIT;\n", text=True, check=True, timeout=20)

def fetch(source):
    try:
        items = instagram("bikecommuting") if source == "instagram" else google(source)
        print(source, len(items), flush=True)
        return items
    except (OSError, ValueError, KeyError, TypeError, ET.ParseError) as error:
        print(source, type(error).__name__, flush=True)
        return None

def topic_db(sql, database="emw3_script_lab_internal"):
    return subprocess.check_output(
        ["psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-d", database],
        input=sql, text=True, timeout=20,
    )


def save_topic(tag, items, database="emw3_script_lab_internal"):
    for item in items:
        if tag != "bikecommuting" or database != "emw3_script_lab":
            item["id"] = f"instagram:{tag}:{item['id'].rsplit(':', 1)[1]}"
    save(items, database=database)


def collect_requested_topic(database):
    row = topic_db("""
        WITH claimed AS (
        UPDATE script_lab.instagram_topics SET collection_status = 'running', collection_requested_at = now()
        WHERE hashtag = (
            SELECT hashtag FROM script_lab.instagram_topics
            WHERE collection_status = 'queued'
               OR (collection_status = 'running' AND collection_requested_at < now() - interval '5 minutes')
            ORDER BY collection_requested_at LIMIT 1 FOR UPDATE SKIP LOCKED
        )
        RETURNING hashtag, collection_requested_at
        )
        SELECT json_build_array(hashtag, collection_requested_at) FROM claimed;
    """, database).strip()
    if not row:
        return
    tag, claimed_at = json.loads(row)
    status = "done"
    try:
        save_topic(tag, instagram(tag), database)
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as error:
        print("Instagram topic", tag, "failed:", type(error).__name__, flush=True)
        status = "failed"
    key = tag.encode().hex()
    timestamp = claimed_at.encode().hex()
    topic_db(f"""
        UPDATE script_lab.instagram_topics SET collection_status = '{status}'
        WHERE hashtag = convert_from(decode('{key}', 'hex'), 'UTF8')
          AND collection_requested_at = convert_from(decode('{timestamp}', 'hex'), 'UTF8')::timestamptz
          AND collection_status = 'running';
    """, database)
    print("Instagram topic", tag, status, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    source_options = parser.add_mutually_exclusive_group()
    source_options.add_argument("--instagram-only", action="store_true", help="Collect Instagram #bikecommuting")
    source_options.add_argument("--google-only", action="store_true", help="Collect Google Trends for the configured markets")
    source_options.add_argument("--requested-instagram", action="store_true", help="Collect the next requested internal topic")
    parser.add_argument("--customer", action="store_true", help="Serve customer-requested Instagram collections")
    args = parser.parse_args()
    if args.requested_instagram:
        collect_requested_topic("emw3_script_lab" if args.customer else "emw3_script_lab_internal")
        raise SystemExit(0)
    if args.instagram_only:
        topics = {db: topic_db("SELECT hashtag FROM script_lab.instagram_topics ORDER BY created_at;", db).splitlines()
                  for db in ("emw3_script_lab", "emw3_script_lab_internal")}
        snapshots = {}
        failures = 0
        for db, tags in topics.items():
            for tag in tags:
                try:
                    if tag not in snapshots:
                        snapshots[tag] = instagram(tag)
                    save_topic(tag, [dict(item) for item in snapshots[tag]], db)
                    print("Instagram topic", tag, db, "candidates:", len(snapshots[tag]), flush=True)
                except (OSError, ValueError, subprocess.SubprocessError) as error:
                    failures += 1
                    print("Instagram topic", tag, "failed:", type(error).__name__, flush=True)
        raise SystemExit(int(bool(failures and not snapshots)))
    sources = MARKETS
    with ThreadPoolExecutor(max_workers=4) as pool:
        batches = list(pool.map(fetch, sources))
    save([item for batch in batches if batch is not None for item in batch])
    if args.google_only:
        failed = [market for market, batch in zip(MARKETS, batches) if batch is None]
        if failed:
            print("Google Trends unavailable this run:", ", ".join(failed), flush=True)
        if len(failed) == len(MARKETS):
            raise SystemExit(1)
