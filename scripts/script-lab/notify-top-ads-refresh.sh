#!/usr/bin/env bash
set -euo pipefail
if [[ ${1:-} != --verified-login-required ]]; then
  status=$(systemctl show emw3-script-lab-top-ads.service --property=ExecMainStatus --value)
  [[ "$status" == 23 ]] || exit 0
fi

state="$HOME/.local/share/script-lab/top-ads"
install -d -m 0700 "$state/login-notices"
exec 9>"$state/login-notices/.lock"
flock 9
marker="$state/login-notices/$(TZ=Europe/London date +%F)"
[[ ! -f "$marker" ]] || exit 0
message='TikTok Top Ads 每日刷新暂停：EC2 的 AI Video Chrome 登录已失效。请在专用 Chrome 里重新登录 TikTok Creative Center。已有趋势和分析已保留。'
/usr/bin/python3 scripts/testing-refresh/notify.py "$message"
touch "$marker"
