import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

from trend_video_evidence import FFMPEG, make_sheet, valid

PSQL=["psql","-XAtq","-v","ON_ERROR_STOP=1","-d","emw3_script_lab"]

MARKET=os.environ.get("SCRIPT_LAB_TOP_ADS_MARKET", "GB")
if MARKET not in json.loads(Path(__file__).with_name("top-ads-markets.json").read_text()):
    sys.exit("Unsupported TikTok market")
ID_PREFIX="top-ads:" if MARKET == "GB" else f"top-ads:{MARKET}:"
def db(sql):
    return subprocess.check_output(PSQL,input=sql,text=True,timeout=25)

def save(rows):
    encoded=json.dumps(rows,ensure_ascii=False).encode().hex()
    sql=f"""
BEGIN;
WITH updated AS (
 UPDATE script_lab.trend_references t SET item=t.item ||
 jsonb_build_object('hook',r->'hook','takeaway',r->'takeaway','evidence',r->'evidence',
 'analysisBasis','video','videoAnalysis',r->'videoAnalysis')
 FROM jsonb_array_elements(convert_from(decode('{encoded}','hex'),'UTF8')::jsonb) r
 WHERE t.id='{ID_PREFIX}' || (r->>'id') AND t.item->>'market'='{MARKET}'
   AND t.item->>'kind'='ad' AND NOT COALESCE(t.item->'videoAnalysis','{{}}'::jsonb) ? 'sourceBreakdown'
 RETURNING t.id
)
SELECT count(*) FROM updated;
COMMIT;
"""
    return int(db(sql).strip())

PROMPT=Path(__file__).with_name("top-ads-analysis-prompt.txt").read_text()

rows = json.loads(db(f"""SELECT COALESCE(json_agg(json_build_object(
    'id', substring(id, {len(ID_PREFIX) + 1}), 'src', item->>'video',
    'duration', item->'durationSeconds') ORDER BY checked_at DESC), '[]'::json)
FROM script_lab.trend_references
WHERE id LIKE '{ID_PREFIX}%' AND item->>'kind'='ad' AND item->>'market'='{MARKET}' AND expires_at > now()
  AND NULLIF(btrim(item->>'video'), '') IS NOT NULL
  AND NOT COALESCE(item->'videoAnalysis','{{}}'::jsonb) ? 'sourceBreakdown';"""))
if len(sys.argv) > 1:
    fresh = {row["id"]: row for row in map(json.loads, Path(sys.argv[1]).read_text().splitlines())}
    rows = [fresh.get(row["id"], row) for row in rows]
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
        path=make_sheet(row, folder, attempts=2)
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
