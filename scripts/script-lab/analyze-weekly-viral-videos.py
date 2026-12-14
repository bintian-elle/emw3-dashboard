#!/usr/bin/env python3
"""Analyze only new public posts in the current weekly Viral Format batch."""
import argparse
import json
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import re
import runpy
import signal
import subprocess
import tempfile
import time
from urllib.parse import urlsplit

from trend_video_evidence import valid

ROOT = Path(__file__).resolve().parent
WORKER = runpy.run_path(str(ROOT / "analyze-video-example.py"))
PUBLIC_POST = runpy.run_path(str(ROOT / "refresh-weekly-viral-metrics.py"))
db = WORKER["database"]
sql_text = WORKER["sql_text"]
PROMPT = (ROOT / "top-ads-analysis-prompt.txt").read_text().replace("the UK Top Ads", "public short videos")


def run_analysis_model(output, sheet, post_id, duration):
    command = ["codex", "exec", "--ephemeral", "--sandbox", "read-only",
               "-c", 'model_reasoning_effort="low"', "-o", str(output), "-i", str(sheet), "-"]
    with subprocess.Popen(command, cwd=WORKER["PROJECT_HOME"], stdin=subprocess.PIPE,
                          stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, start_new_session=True) as process:
        try:
            _, stderr = process.communicate(input=f"{PROMPT}\nAd IDs: {post_id}. Source duration: {duration:.2f}s.", timeout=210)
        except subprocess.TimeoutExpired:
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            process.communicate()
            raise
        if process.returncode:
            raise subprocess.CalledProcessError(process.returncode, command, stderr=stderr)


def analyze(item, *, player_only=False):
    source = WORKER["source_from_url"](item["url"])
    if item["id"] != f"viral-format:{source['key']}":
        raise ValueError("Original post ID does not match")
    with tempfile.TemporaryDirectory(prefix="script-lab-viral-analysis-") as tmp:
        folder = Path(tmp)
        sampled = None if player_only else sample_public_media(source, folder)
        if sampled is None:
            sampled = sample_player(item, source, folder)
        if sampled is None:
            return None
        duration, frames, sheet = sampled
        print(f"{item['id']}: sampled {len(frames)} frames", flush=True)
        post_id = source["id"]
        output = folder / "result.json"
        for attempt in range(2):
            started = time.monotonic()
            try:
                output.unlink(missing_ok=True)
                run_analysis_model(output, sheet, post_id, duration)
                raw = output.read_text().strip()
                if raw.startswith("```"):
                    raw = raw.split("\n", 1)[1].rsplit("```", 1)[0]
                rows = json.loads(raw)["ads"]
                if len(rows) != 1 or rows[0]["id"] != post_id or not valid(rows[0]):
                    raise ValueError("Invalid analysis response")
                return {key: rows[0][key] for key in ("hook", "takeaway", "evidence", "videoAnalysis")}
            except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as exc:
                elapsed = round(time.monotonic() - started)
                print(f"{item['id']}: analysis attempt {attempt + 1} failed after {elapsed}s ({type(exc).__name__})", flush=True)
                if attempt == 1:
                    raise


def sample_player(item, source, folder):
    try:
        completed = subprocess.run(["node", str(ROOT / "capture-youtube-example.mjs"),
            source["id"], str(folder), source["platform"], item["url"]],
            timeout=250, check=True, capture_output=True, text=True)
        decoded = json.loads(completed.stdout)
        duration = decoded["duration"]
        frames = [(frame["time"], folder / frame["file"]) for frame in decoded["frames"]]
        sheet = WORKER["contact_sheet"](frames, folder)
        print(f"{item['id']}: player confirmed, {len(frames)} captured frames", flush=True)
        return duration, frames, sheet
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as exc:
        detail = next((line.strip() for line in (getattr(exc, "stderr", "") or "").splitlines()
                       if re.match(r"^[A-Za-z]*Error:", line)), type(exc).__name__)
        print(f"{item['id']}: embedded player: {detail}", flush=True)
        return None


def sample_public_media(source, folder):
    python = Path(os.environ.get("SCRIPT_LAB_WEEKLY_YTDLP_PYTHON",
        Path.home() / ".local/share/script-lab/weekly-yt-dlp/bin/python"))
    if python.is_file():
        for mode in ("default", "chrome"):
            media_folder = folder / f"yt-dlp-{mode}"
            media_folder.mkdir()
            try:
                media = WORKER["public_post_media"](source, media_folder, python=python, impersonate=mode == "chrome")
            except (OSError, ValueError, subprocess.SubprocessError) as exc:
                print(f"{source['key']}: yt-dlp {mode} failed ({type(exc).__name__})", flush=True)
            else:
                print(f"{source['key']}: yt-dlp {mode} downloaded MP4", flush=True)
                break
        else:
            media = None
    else:
        print(f"{source['key']}: weekly yt-dlp environment unavailable", flush=True)
        media = None

    if media is None:
        media_folder = folder / "direct-media"
        media_folder.mkdir()
        try:
            original = PUBLIC_POST["read_public_post"](source).get("media")
            safe_media = WORKER["verified_media_url"]({"video": original})
            if not safe_media and source["platform"] == "tiktok" and isinstance(original, str):
                parsed = urlsplit(original)
                if (parsed.scheme == "https" and not parsed.username and not parsed.password
                        and not parsed.port and (parsed.hostname or "").endswith(".tiktok.com")):
                    safe_media = original
            if not safe_media:
                raise ValueError("Public MP4 link is unavailable")
            media = WORKER["trend_media"](safe_media, media_folder)
        except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as exc:
            print(f"{source['key']}: direct media unavailable ({type(exc).__name__})", flush=True)
            return None
    duration, frames = WORKER["sample_file"](media, media_folder, adaptive=True)
    return duration, frames, WORKER["contact_sheet"](frames, media_folder)


def process(item, *, player_only=False):
    try:
        result = analyze(item, player_only=player_only)
    except subprocess.CalledProcessError as exc:
        stderr = (exc.stderr or b"").decode(errors="replace") if isinstance(exc.stderr, bytes) else (exc.stderr or "")
        errors = [line for line in stderr.splitlines() if "ERROR:" in line]
        reason = errors[-1].split("ERROR:", 1)[-1].strip()[:180] if errors and "yt_dlp" in exc.cmd else "processing failed"
        print(f"{item['id']}: skipped ({reason})", flush=True)
        return False
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as exc:
        print(f"{item['id']}: skipped ({type(exc).__name__})", flush=True)
        return False
    if result is None:
        print(f"{item['id']}: skipped (video unavailable)", flush=True)
        return False
    result["analysisBasis"] = "video"
    db(f"""
        WITH saved AS (
          UPDATE script_lab.trend_references SET item=item || {sql_text(json.dumps(result, ensure_ascii=False))}::jsonb
          WHERE id={sql_text(item['id'])} AND item->>'url'={sql_text(item['url'])}
            AND item#>'{{videoAnalysis,sourceBreakdown}}' IS NULL
          RETURNING id
        ) SELECT to_json(count(*)) FROM saved;
    """)
    print(f"{item['id']}: original script and storyboard saved", flush=True)
    return True


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--player-only", action="store_true")
    parser.add_argument("--platform", choices=("instagram", "tiktok"))
    args = parser.parse_args()
    rows = db("""
      SELECT item FROM script_lab.trend_references
      WHERE id LIKE 'viral-format:%' AND expires_at>now()
        AND item#>'{videoAnalysis,sourceBreakdown}' IS NULL
      ORDER BY checked_at DESC, id;
    """)
    if args.platform:
        rows = [item for item in rows if item["id"].startswith(f"viral-format:{args.platform}:")]
    print(f"Weekly videos needing original analysis: {len(rows)}", flush=True)
    with ThreadPoolExecutor(max_workers=2) as pool:
        outcomes = list(pool.map(lambda row: process(row, player_only=args.player_only), rows))
    completed = sum(outcomes)
    skipped = len(outcomes) - completed
    print(f"AI Video completed {completed}/{len(outcomes)}; skipped {skipped}", flush=True)
    # Skipped items remain eligible for a later run. Job-level errors still propagate.
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
