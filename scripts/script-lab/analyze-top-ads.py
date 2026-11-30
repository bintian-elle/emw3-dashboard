import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.request
from pathlib import Path
from PIL import Image,ImageDraw

PSQL=["psql","-XAtq","-v","ON_ERROR_STOP=1","-d","emw3_script_lab"]
FFMPEG=os.environ.get("SCRIPT_LAB_FFMPEG") or shutil.which("ffmpeg")
def db(sql):
    return subprocess.check_output(PSQL,input=sql,text=True,timeout=25)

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
        draw.text((8,7),f"Ad {ad_id} | source {duration:.2f}s | frames at a 3 fps sampling grid",fill="white")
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

def save(rows):
    encoded=json.dumps(rows,ensure_ascii=False).encode().hex()
    sql=f"""
BEGIN;
WITH updated AS (
 UPDATE script_lab.trend_references t SET item=t.item ||
 jsonb_build_object('hook',r->'hook','takeaway',r->'takeaway','evidence',r->'evidence',
 'analysisBasis','video','videoAnalysis',r->'videoAnalysis')
 FROM jsonb_array_elements(convert_from(decode('{encoded}','hex'),'UTF8')::jsonb) r
 WHERE t.id='top-ads:' || (r->>'id') AND t.item->>'market'='GB'
   AND t.item->>'kind'='ad' AND NOT COALESCE(t.item->'videoAnalysis','{{}}'::jsonb) ? 'sourceBreakdown'
 RETURNING t.id
)
SELECT count(*) FROM updated;
COMMIT;
"""
    return int(db(sql).strip())

PROMPT=Path(__file__).with_name("top-ads-analysis-prompt.txt").read_text()

source=Path(sys.argv[1])
rows=list(map(json.loads,source.read_text().splitlines()))
pending=set(db("""SELECT split_part(id,':',2) FROM script_lab.trend_references WHERE item->>'kind'='ad' AND item->>'market'='GB' AND expires_at > now() AND item ? 'video' AND NOT COALESCE(item->'videoAnalysis','{}'::jsonb) ? 'sourceBreakdown';""").splitlines())
rows=[r for r in rows if r["id"] in pending]
print("Pending new or unfinished ads:",len(rows),flush=True)
if not rows:
    sys.exit(0)
if not FFMPEG:
    sys.exit("FFmpeg is unavailable")
finished=0
with tempfile.TemporaryDirectory(prefix="script-lab-ai-ad-") as temp:
 folder=Path(temp)
 ready=[]
 for row in rows:
    try:
        assert re.fullmatch(r"\d{15,24}",row["id"])
        path=make_sheet(row,folder)
        ready.append((row["id"],path))
        print("Frames ready:",row["id"],flush=True)
    except (ValueError, OSError, subprocess.SubprocessError) as exc:
        print("Frames failed:",row["id"],type(exc).__name__,flush=True)
 for offset in range(0,len(ready),3):
    batch=ready[offset:offset+3]
    expected={i for i,p in batch}
    for attempt in range(2):
        try:
            output=folder/"result.json"
            output.unlink(missing_ok=True)
            args=["codex","exec","--ephemeral","--sandbox","read-only","-c",'model_reasoning_effort="low"',"-o",str(output)]
            for _,image in batch: args.extend(["-i",str(image)])
            proc=subprocess.run(args+["-"],cwd=Path.home()/"work/emw3-anc/video",input=PROMPT+"\nAd IDs: "+", ".join(i for i,p in batch),text=True,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,timeout=240)
            if proc.returncode:
                print("AI Video failed:",proc.returncode,proc.stderr.splitlines()[-2:],flush=True)
                continue
            raw=output.read_text().strip()
            if raw.startswith("```"): raw=raw.split("\n",1)[1].rsplit("```",1)[0]
            result=json.loads(raw)["ads"]
            if len(result)!=len(expected) or {r["id"] for r in result}!=expected or not all(valid(r) for r in result): raise ValueError("Invalid analysis response")
            saved=save(result)
            finished+=saved
            print("Saved:",saved,flush=True)
            break
        except (OSError,ValueError,KeyError,TypeError,subprocess.SubprocessError) as exc:
            print("Analysis retry:",type(exc).__name__,flush=True)
    else:
        print("Unfinished:",",".join(sorted(expected)),flush=True)

if finished != len(rows):
    sys.exit("Some source analyses are unfinished; the next run will retry them.")
