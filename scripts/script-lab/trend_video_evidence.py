import os
import re
import shutil
import subprocess
import time
import urllib.request
from urllib.error import HTTPError
from PIL import Image, ImageDraw

FFMPEG = os.environ.get("SCRIPT_LAB_FFMPEG") or shutil.which("ffmpeg")

def retry_stage(stage, action, attempts):
    for attempt in range(attempts):
        try:
            return action(attempt)
        except (OSError, ValueError, subprocess.SubprocessError) as exc:
            if isinstance(exc, HTTPError) and exc.code not in (408, 429) and exc.code < 500:
                raise
            if attempt + 1 == attempts:
                raise
            print(f"{stage} retry: {type(exc).__name__}", flush=True)
            time.sleep(2 ** attempt)


def make_sheet(row, folder, attempts=1):
    ad_id = row["id"]
    request = urllib.request.Request(row["src"], headers={"User-Agent": "Mozilla/5.0"})
    video = folder / (ad_id + ".mp4")

    def download(attempt):
        with urllib.request.urlopen(request, timeout=24 + 12 * attempt) as response:
            data = response.read(50_000_001)
        if len(data) > 50_000_000 or b"ftyp" not in data[:512]:
            raise ValueError("Invalid MP4")
        video.write_bytes(data)

    try:
        retry_stage("Download", download, attempts)
        duration = row.get("duration")
        if not duration:
            probe = subprocess.run([FFMPEG, "-hide_banner", "-i", str(video)],
                                   capture_output=True, text=True, timeout=20)
            match = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", probe.stderr)
            if not match:
                raise ValueError("Video duration is unavailable")
            hours, minutes, seconds = map(float, match.groups())
            duration = hours * 3600 + minutes * 60 + seconds
        frames=sorted({round(t*3) for t in (0, 1/3, 2/3, 1, 1.67, 2.33, 3, duration*.35,duration*.55,duration*.75,max(0,duration-.5)) if t<duration})
        selection = "+".join(f"eq(n,{i})" for i in frames)
        scale = "scale=212:220:force_original_aspect_ratio=decrease"

        def extract(attempt):
            for path in folder.glob(ad_id + "_*.jpg"):
                path.unlink()
            base = [FFMPEG, "-hide_banner", "-v", "error", "-threads", "1"]
            if attempt == 0:
                subprocess.run(base + ["-i", str(video), "-map", "0:v:0", "-vf",
                    f"fps=3,select='{selection}',{scale}", "-fps_mode", "vfr", "-threads", "1",
                    str(folder / (ad_id + "_%02d.jpg"))], timeout=90, check=True, capture_output=True)
            else:
                for index, frame in enumerate(frames, 1):
                    subprocess.run(base + ["-ss", str(frame / 3), "-i", str(video), "-map", "0:v:0",
                        "-frames:v", "1", "-vf", scale, "-threads", "1",
                        str(folder / f"{ad_id}_{index:02d}.jpg")], timeout=12, check=True, capture_output=True)
            images = sorted(folder.glob(ad_id + "_*.jpg"))
            if len(images) != len(frames):
                raise ValueError("Unexpected frame count")
            return images

        images = retry_stage("Frame extraction", extract, attempts)
        sheet=Image.new("RGB",(864,764),"#171a21")
        draw=ImageDraw.Draw(sheet)
        draw.text((8,7),f"Video {ad_id} | source {duration:.2f}s | frames at a 3 fps sampling grid",fill="white")
        for index,(frame,path) in enumerate(zip(frames,images)):
            x=(index%4)*216
            y=24+(index//4)*246
            with Image.open(path) as image:
                sheet.paste(image,(x+(216-image.width)//2,y+18))
            draw.text((x+8,y+3),f"{frame/3:.2f}s",fill="white")
            path.unlink()
        result=folder/(ad_id+".jpg")
        sheet.save(result,quality=89)
        return result
    finally:
        video.unlink(missing_ok=True)
        for frame in folder.glob(ad_id + "_*.jpg"):
            frame.unlink(missing_ok=True)

def bilingual(pair):
    return isinstance(pair,list) and len(pair)==2 and all(isinstance(v,str) and v.strip() for v in pair)

def valid(row):
    a=row["videoAnalysis"]
    sourceBreakdown=a["sourceBreakdown"]
    scenes=sourceBreakdown["storyboard"]
    return all(bilingual(x) for x in (row["hook"],row["takeaway"],a["shots"],a["pacing"],a["captions"],sourceBreakdown["script"])) and bool(row["evidence"].strip()) and 3<=len(scenes)<=5 and len({s["time"] for s in scenes})==len(scenes) and all(s["time"].strip() and bilingual(s["visual"]) and bilingual(s["copy"]) for s in scenes)
