#!/usr/bin/env python3
"""Import the latest curated Viral Format batch into the shared Script Lab feed."""
import argparse
import csv
import io
import json
import re
import subprocess
from urllib.parse import urlsplit
from urllib.request import urlopen

SHEET = "https://docs.google.com/spreadsheets/d/1cu7SO0wPjMM4SpuBYawfKvZrCZFwkdAGBLfh-IM5hp0"
EXPORT = SHEET + "/export?format=csv&gid=0"


def read_batch(content, batch=None):
    reader = csv.DictReader(io.StringIO(content))
    date, category, details, performance, link = reader.fieldnames or []
    latest = re.fullmatch(r"Date\((\d{1,2})[-/](\d{1,2}) Updated\)", date.strip(), re.I)
    if not latest or [category, details, performance, link] != ["Category", "Details", "Performance", "Link"]:
        raise ValueError("Unrecognized Viral Format columns")
    selected = tuple(map(int, batch.split("/"))) if batch else tuple(map(int, latest.groups()))
    items = {}
    for row in reader:
        day = re.fullmatch(r"(\d{1,2})/(\d{1,2})", (row.get(date) or "").strip())
        if not day or tuple(map(int, day.groups())) != selected:
            continue
        analysis = (row.get(details) or "").strip()
        source = urlsplit((row.get(link) or "").strip())
        if not analysis or source.scheme != "https" or source.username or source.password:
            continue
        if source.netloc.lower() in ("www.tiktok.com", "tiktok.com"):
            platform = "tiktok"
            video = re.fullmatch(r"/@[\w.]+/video/(\d{15,24})/?", source.path)
        elif source.netloc.lower() in ("www.instagram.com", "instagram.com"):
            platform = "instagram"
            video = re.fullmatch(r"/(?:reel|p)/([A-Za-z0-9_-]+)/?", source.path)
        else:
            continue
        if not video:
            continue
        item_id = f"viral-format:{platform}:{video[1]}"
        title, _, body = analysis.partition("\n")
        items.setdefault(item_id, {
            "id": item_id, "source": "tiktok", "kind": "video", "rank": len(items) + 1,
            "title": re.sub(r"^Title:\s*", "", title, flags=re.I).strip(),
            "url": source._replace(query="", fragment="").geturl(), "market": None,
            "publishedAt": None, "coverageHours": 168, "metrics": [],
            "weekly": {"platform": platform, "batch": f"{selected[0]}/{selected[1]}",
                       "category": (row.get(category) or "").strip(),
                       "performance": (row.get(performance) or "").strip(),
                       "analysis": body.strip() or analysis},
        })
    if not items:
        raise ValueError("No analyzed videos found in the selected batch")
    return list(items.values())


def publish(rows):
    data = json.dumps(rows, ensure_ascii=False).encode().hex()
    sql = f"""
BEGIN;
SELECT pg_advisory_xact_lock(60419, 20261211);
WITH incoming AS (
  SELECT item FROM jsonb_array_elements(convert_from(decode('{data}', 'hex'), 'UTF8')::jsonb) AS rows(item)
), saved AS (
  INSERT INTO script_lab.trend_references (id, item, checked_at, expires_at)
  SELECT item->>'id', item, now(), 'infinity'::timestamptz FROM incoming
  ON CONFLICT (id) DO UPDATE SET
    item=CASE WHEN trend_references.item#>'{{videoAnalysis,sourceBreakdown}}' IS NOT NULL
      THEN trend_references.item || excluded.item ELSE excluded.item END,
    checked_at=excluded.checked_at, expires_at=excluded.expires_at
  RETURNING id
)
UPDATE script_lab.trend_references AS old SET expires_at=now()
WHERE old.id LIKE 'viral-format:%' AND old.expires_at>now()
  AND NOT EXISTS (SELECT 1 FROM saved WHERE saved.id=old.id);
COMMIT;
"""
    subprocess.run(["psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-d", "emw3_script_lab"],
                   check=True, input=sql, text=True, timeout=30)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--batch", help="Import a specific sheet date, such as 12/11")
    parser.add_argument("--check", action="store_true", help="Read and validate without writing to the database")
    args = parser.parse_args()
    with urlopen(EXPORT, timeout=35) as response:
        data = response.read(2_000_001)
        if response.headers.get_content_type() != "text/csv" or len(data) > 2_000_000:
            raise SystemExit("Unexpected Google Sheets export")
    items = read_batch(data.decode("utf-8-sig"), args.batch)
    if not args.check:
        publish(items)
    counts = {platform: sum(item["weekly"]["platform"] == platform for item in items)
              for platform in ("tiktok", "instagram")}
    print(f"Viral Format {items[0]['weekly']['batch']}: {counts}")
