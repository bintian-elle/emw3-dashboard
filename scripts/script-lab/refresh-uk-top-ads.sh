#!/usr/bin/env bash
set -euo pipefail
umask 077

tools_dir=$(cd "$(dirname "$0")" && pwd)
guest=false
check_only=false
all_markets=false
market=
while (($#)); do
  case "$1" in
    --guest) guest=true ;;
    --check) check_only=true ;;
    --all-markets) all_markets=true ;;
    --market) market=${2:?Missing market code}; shift ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done
if "$all_markets"; then
  if [[ -n "$market" ]] || ! "$guest"; then echo "Use --guest --all-markets without --market." >&2; exit 2; fi
  markets=$(node -e 'console.log(Object.keys(require(process.argv[1])).join("\n"))' "$tools_dir/top-ads-markets.json")
  SCRIPT_LAB_TOP_ADS_ANALYSIS_DIR=$(mktemp -d /tmp/script-lab-top-ads-analysis.XXXXXX)
  export SCRIPT_LAB_TOP_ADS_ANALYSIS_DIR
  trap 'rm -rf -- "$SCRIPT_LAB_TOP_ADS_ANALYSIS_DIR"' EXIT
  completed=()
  failed=()
  check_args=()
  if "$check_only"; then check_args+=(--check); fi
  while read -r market; do
    echo "Refreshing $market Top Ads as a guest."
    if bash "$tools_dir/refresh-uk-top-ads.sh" --guest --market "$market" "${check_args[@]}"; then
      completed+=("$market")
    else
      failed+=("$market")
    fi
  done <<< "$markets"
  echo "Guest Top Ads completed: ${completed[*]:-none}; unsuccessful: ${failed[*]:-none}."
  analysis_failed=()
  if "$check_only"; then [[ -z "${failed[*]:-}" ]]; exit; fi
  while read -r market; do
    links="$SCRIPT_LAB_TOP_ADS_ANALYSIS_DIR/$market.jsonl"
    link_args=()
    if [[ -s "$links" ]]; then link_args+=("$links"); fi
    echo "Analyzing $market Top Ads."
    if ! SCRIPT_LAB_TOP_ADS_MARKET="$market" python3 "$tools_dir/analyze-top-ads.py" "${link_args[@]}"; then analysis_failed+=("$market"); fi
  done <<< "$markets"
  echo "Guest Top Ads analysis incomplete: ${analysis_failed[*]:-none}."
  [[ -z "${failed[*]:-}" && -z "${analysis_failed[*]:-}" ]]
  exit
fi
market=${market:-GB}
node -e 'if (!Object.hasOwn(require(process.argv[1]), process.argv[2])) process.exit(1)' "$tools_dir/top-ads-markets.json" "$market" || {
  echo "Unsupported TikTok market." >&2; exit 2;
}
export SCRIPT_LAB_TOP_ADS_MARKET="$market"
state="$HOME/.local/share/script-lab/top-ads"
install -d -m 0755 "$state"
lock="$state/.daily-refresh.lock"
if "$guest" && [[ "$market" != GB ]]; then lock="$state/.daily-refresh-$market.lock"; fi
exec 9>"$lock"
flock -n 9 || { echo "A TikTok Top Ads refresh is already running for $market."; exit 75; }
run_dir=$(mktemp -d /tmp/script-lab-top-ads-refresh.XXXXXX)
profile="$HOME/.local/share/ai-video-tiktok-chrome"
if "$guest"; then profile="$run_dir/guest-chrome"; fi
export SCRIPT_LAB_TOP_ADS_PROFILE="$profile"
chrome_started=false
chrome_connected=false
chrome_task=
chrome_reachable() {
  local port
  test -s "$profile/DevToolsActivePort" || return 1
  port=$(head -n 1 "$profile/DevToolsActivePort")
  [[ "$port" =~ ^[0-9]+$ ]] && curl -fsS --max-time 2 "http://127.0.0.1:$port/json/version" >/dev/null 2>&1
}
close_chrome() {
  if "$chrome_connected"; then
    timeout 30 node "$tools_dir/capture-top-ad-videos.cjs" --close-browser || true
    for _ in {1..30}; do [[ ! -L "$profile/SingletonLock" ]] && break; sleep 1; done
    [[ ! -L "$profile/SingletonLock" ]] || return 1
    chrome_connected=false
  fi
  if "$chrome_started"; then
    if kill -0 "$chrome_task" 2>/dev/null; then
      for _ in {1..10}; do kill -0 "$chrome_task" 2>/dev/null || break; sleep 1; done
    fi
    if kill -0 "$chrome_task" 2>/dev/null; then return 1; fi
    wait "$chrome_task" || true
    chrome_started=false
  fi
}
cleanup() {
  close_chrome || true
  rm -rf -- "$run_dir"
}
trap cleanup EXIT
if ! "$guest"; then test -d "$profile"; fi

status=0
if ! chrome_reachable; then
  xvfb-run -a -s "-screen 0 1600x1100x24" google-chrome --user-data-dir="$profile" \
    --remote-debugging-address=127.0.0.1 --remote-debugging-port=0 --no-first-run \
    --disable-dev-shm-usage --window-size=1500,1000 --new-window \
    "https://ads.tiktok.com/business/creativecenter/inspiration/topads/pc/en?region=$market&period=7" \
    9>&- >"$run_dir/chrome.log" 2>&1 &
  chrome_task=$!
  chrome_started=true
  for _ in {1..45}; do
    chrome_reachable && break
    kill -0 "$chrome_task" 2>/dev/null || { echo "Dedicated Chrome failed to start." >&2; exit 1; }
    sleep 1
  done
  chrome_reachable || { echo "Dedicated Chrome could not be reached." >&2; exit 1; }
fi
chrome_connected=true
read_args=()
minimum=18
if "$guest"; then read_args+=(--guest); minimum=1; fi
if ! "$chrome_started"; then read_args+=(--refresh); fi
for _ in {1..3}; do
  status=0
  timeout 240 node "$tools_dir/read-uk-top-ads.cjs" "${read_args[@]}" >"$run_dir/ranking.json" || status=$?
  if (( status == 0 || status == 23 )) || { (( status == 2 )) && [[ $(python3 -c 'import json,sys; print(len(json.load(open(sys.argv[1]))["items"]))' "$run_dir/ranking.json") -ge "$minimum" ]]; }; then
    break
  fi
  sleep 4
done
if (( status != 0 && status != 2 )); then exit "$status"; fi

python3 - "$run_dir" <<'PY'
import json,sys
from pathlib import Path
directory=Path(sys.argv[1])
snapshot=json.loads((directory/"ranking.json").read_text())
minimum, maximum = (1, 5) if snapshot.get("access") == "guest" else (18, 20)
if not minimum <= len(snapshot["items"]) <= maximum:
    sys.exit("The desktop ranking returned an incomplete snapshot; previous data retained.")
print(f"Collected {len(snapshot['items'])} {snapshot['market']} Top Ads cards in {snapshot.get('access')} mode.")
(directory/"ids.json").write_text(json.dumps([item["id"] for item in snapshot["items"]]))
PY
SCRIPT_LAB_TOP_ADS_TAB_ID=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["tabId"])' "$run_dir/ranking.json")
export SCRIPT_LAB_TOP_ADS_TAB_ID
timeout 420 node "$tools_dir/capture-top-ad-videos.cjs" "$run_dir/ids.json" >"$run_dir/media.jsonl"
close_chrome || { echo "Chrome did not shut down after capture." >&2; exit 1; }
python3 "$tools_dir/verify-top-ads-links.py" "$run_dir"
if "$check_only"; then
  echo "Read-only check complete; ranking and verified links were not published."
  exit 0
fi
python3 "$tools_dir/publish-uk-top-ads.py" --daily-refresh <"$run_dir/verified-ranking.json"
if [[ -s "$run_dir/verified-links.jsonl" ]]; then
  if [[ -n "${SCRIPT_LAB_TOP_ADS_ANALYSIS_DIR:-}" ]]; then
    cp "$run_dir/verified-links.jsonl" "$SCRIPT_LAB_TOP_ADS_ANALYSIS_DIR/$market.jsonl"
  else
    python3 "$tools_dir/analyze-top-ads.py" "$run_dir/verified-links.jsonl"
  fi
fi
