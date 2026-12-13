"""Validate CDN links without sending browser credentials or retaining video files."""
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import sys
from urllib.parse import urlsplit
from urllib.request import Request, urlopen


def verify(row):
    try:
        source = urlsplit(row["src"])
        if source.scheme != "https" or not (source.hostname or "").endswith(".tiktokcdn.com") or source.username or source.password:
            return False
        request = Request(row["src"], headers={"Range": "bytes=0-511"})
        with urlopen(request, timeout=15) as response:
            return (response.status in (200, 206) and response.headers.get_content_type() == "video/mp4"
                    and b"ftyp" in response.read(512))
    except (KeyError, OSError, ValueError):
        return False


directory = Path(sys.argv[1])
snapshot = json.loads((directory / "ranking.json").read_text())
rows = list(map(json.loads, (directory / "media.jsonl").read_text().splitlines()))
with ThreadPoolExecutor(max_workers=4) as pool:
    verified = {row["id"]: row for row, ok in zip(rows, pool.map(verify, rows)) if ok}
links = []
for item in snapshot["items"]:
    link = verified.get(item["id"])
    if link:
        item["video"] = link
        links.append(link)
(directory / "verified-links.jsonl").write_text("".join(json.dumps(row) + "\n" for row in links))
(directory / "verified-ranking.json").write_text(json.dumps(snapshot))
print(f"Verified {len(links)}/{len(snapshot['items'])} anonymous TikTok direct links.")
if not links and snapshot.get("access") != "guest":
    sys.exit("No video links could be verified; previous data retained.")
