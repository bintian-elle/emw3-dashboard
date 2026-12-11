import os
import re
import shutil
import subprocess
import urllib.request
from PIL import Image, ImageDraw

FFMPEG = os.environ.get("SCRIPT_LAB_FFMPEG") or shutil.which("ffmpeg")

def make_sheet(row, folder):
    ad_id=row["id"]
    request=urllib.request.Request(row["src"],headers={"User-Agent":"Mozilla/5.0"})
    video=folder/(ad_id+".mp4")
    try:
        with urllib.request.urlopen(request,timeout=24) as r:
            data=r.read(50_000_001)
        if len(data)>50_000_000 or b"ftyp" not in data[:512]: raise ValueError("Invalid MP4")
        video.write_bytes(data)
        del data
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
        selection="+".join(f"eq(n,{i})" for i in frames)
        subprocess.run([FFMPEG,"-hide_banner","-v","error","-threads","1","-i",str(video),"-map","0:v:0","-vf",f"fps=3,select='{selection}',scale=212:220:force_original_aspect_ratio=decrease","-fps_mode","vfr","-threads","1",str(folder/(ad_id+"_%02d.jpg"))],
            timeout=90,check=True,capture_output=True)
        images=sorted(folder.glob(ad_id+"_*.jpg"))
        if len(images)!=len(frames): raise ValueError("Unexpected frame count")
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

def bilingual(pair):
    return isinstance(pair,list) and len(pair)==2 and all(isinstance(v,str) and v.strip() for v in pair)

def valid(row):
    a=row["videoAnalysis"]
    sourceBreakdown=a["sourceBreakdown"]
    scenes=sourceBreakdown["storyboard"]
    return all(bilingual(x) for x in (row["hook"],row["takeaway"],a["shots"],a["pacing"],a["captions"],sourceBreakdown["script"])) and bool(row["evidence"].strip()) and 3<=len(scenes)<=5 and len({s["time"] for s in scenes})==len(scenes) and all(s["time"].strip() and bilingual(s["visual"]) and bilingual(s["copy"]) for s in scenes)
