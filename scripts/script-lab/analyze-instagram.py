"""Analyze new Instagram trend videos with the EC2 AI Video agent."""
import argparse
from collections import defaultdict
from html import unescape
import json
from pathlib import Path
import re
import subprocess
import tempfile
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

from instagram_engagement import instagram_window
from trend_video_evidence import make_sheet, valid

PSQL = ["psql", "-XAtq", "-v", "ON_ERROR_STOP=1"]
PENDING = """
    item->>'source' = 'instagram' AND expires_at > now()
    AND NOT COALESCE(item->'videoAnalysis', '{}'::jsonb) ? 'sourceBreakdown'
"""


def db(sql, database):
    return subprocess.check_output([*PSQL, "-d", database], input=sql, text=True, timeout=25)


def resolve_video(post):
    if post.get("video"):
        return post["video"]
    permalink = urlsplit(post["url"])
    if permalink.scheme != "https" or permalink.netloc != "www.instagram.com":
        return None
    reel = re.fullmatch(r"/reel/([A-Za-z0-9_-]{5,24})/?", permalink.path)
    if not reel:
        return None
    embed = f"https://www.instagram.com/reel/{reel[1]}/embed/"
    request = Request(embed, headers={"User-Agent": "Mozilla/5.0"})
    with urlopen(request, timeout=12) as response:
        if response.geturl().rstrip("/") != embed.rstrip("/"):
            return None
        markup = unescape(response.read(4_000_000).decode(errors="replace"))
    markup = re.sub(r'\\+(?=["/])', "", markup)
    markup = re.sub(r"\\+u0026", "&", markup)
    match = re.search(r'"video_url"\s*:\s*"([^"]+)"', markup)
    if not match:
        return None
    url = urlsplit(match[1])
    if (url.scheme == "https" and url.netloc == url.hostname
            and (url.hostname or "").endswith((".cdninstagram.com", ".fbcdn.net"))):
        return match[1]
    return None


def main(database):
    prompt = Path(__file__).with_name("top-ads-analysis-prompt.txt").read_text()
    prompt = prompt.replace("UK Top Ads", "Instagram #bikecommuting videos").replace(
        "original advertiser's", "original creator's"
    )
    rows = db("""
        SELECT item FROM script_lab.trend_references
        WHERE item->>'source' = 'instagram' AND expires_at > now()
        ORDER BY expires_at DESC;
    """, database)
    by_topic = defaultdict(list)
    for item in map(json.loads, rows.splitlines()):
        by_topic[item.get("hashtag")].append(item)
    pending = [item for items in by_topic.values() for item in instagram_window(items)
               if not (item.get("videoAnalysis") or {}).get("sourceBreakdown")]
    print(f"Instagram videos awaiting AI Video analysis: {len(pending)}", flush=True)
    failed = 0
    for post in pending:
        post_id = post["id"]
        source_id = post_id.rsplit(":", 1)[-1]
        if not post_id.startswith("instagram:") or not re.fullmatch(r"[0-9]{15,24}", source_id):
            failed += 1
            continue
        encoded_id = post_id.encode().hex()
        try:
            video = resolve_video(post)
            if not video:
                print(f"No video available for {post_id}", flush=True)
                continue
            with tempfile.TemporaryDirectory(prefix="script-lab-ai-instagram-") as temp:
                folder = Path(temp)
                sheet = make_sheet({"id": source_id, "src": video}, folder)
                output = folder / "result.json"
                subprocess.run(
                    ["codex", "exec", "--ephemeral", "--sandbox", "read-only",
                     "-c", 'model_reasoning_effort="low"', "-i", str(sheet), "-o", str(output), "-"],
                    input=prompt + "\nVideo ID: " + source_id, text=True,
                    cwd=Path.home() / "work/emw3-anc/video", timeout=240,
                    stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, check=True,
                )
                raw = output.read_text().strip()
                if raw.startswith("```"):
                    raw = raw.split("\n", 1)[1].rsplit("```", 1)[0]
                result, = json.loads(raw)["ads"]
                if result["id"] != source_id or not valid(result):
                    raise ValueError("Invalid AI Video result")
                analysis = {key: result[key] for key in ("hook", "takeaway", "evidence", "videoAnalysis")}
                analysis["analysisBasis"] = "video"
                encoded = json.dumps(analysis, ensure_ascii=False).encode().hex()
                db(f"""
                    UPDATE script_lab.trend_references
                    SET item = item || convert_from(decode('{encoded}', 'hex'), 'UTF8')::jsonb
                    WHERE id = convert_from(decode('{encoded_id}', 'hex'), 'UTF8') AND {PENDING};
                """, database)
                print(f"Saved analysis for {post_id}", flush=True)
        except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as error:
            failed += 1
            print(f"Instagram analysis unfinished for {post_id}: {type(error).__name__}", flush=True)
    return int(failed > 0)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--internal", action="store_true", help="Analyze additional internal topics")
    args = parser.parse_args()
    raise SystemExit(main("emw3_script_lab_internal" if args.internal else "emw3_script_lab"))
