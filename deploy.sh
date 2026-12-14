#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
echo "=== EMW3 Dashboard Deployment ==="
[[ "$(git symbolic-ref --quiet --short HEAD)" == main ]] || { echo "Deploy from main." >&2; exit 1; }

# Prevent two deployments from modifying dependencies/build output together.
exec 9>.git/dashboard-deploy.lock
flock -n 9 || { echo "Another deployment is already running." >&2; exit 1; }

echo "1. Pulling latest code..."
git pull --ff-only origin main
commit=$(git rev-parse HEAD)
[[ "$commit" == "$(git rev-parse origin/main)" ]] || { echo "Deploy the GitHub main commit." >&2; exit 1; }

echo "2. Checking dependencies..."
dependency_key=$(node <<'JS'
const fs = require('node:fs');
const crypto = require('node:crypto');
const hash = crypto.createHash('sha256');
for (const file of ['package.json', 'package-lock.json', '.npmrc']) {
  hash.update(file);
  if (fs.existsSync(file)) hash.update(fs.readFileSync(file));
}
hash.update(JSON.stringify([process.version, process.platform, process.arch,
  process.env.NODE_ENV || '', process.env.npm_config_omit || '']));
console.log(hash.digest('hex'));
JS
)
stamp=node_modules/.dashboard-dependencies
if [[ "${FORCE_INSTALL:-0}" == "1" || ! -f "$stamp" || ! -x node_modules/.bin/next || ! -x node_modules/.bin/tsc ]] || [[ "$(< "$stamp")" != "$dependency_key" ]]; then
  npm ci --include=dev --no-audit --no-fund
  # Only stamp a successful install; npm ci removes an old stamp itself.
  DEPLOY_DEPENDENCY_KEY="$dependency_key" node -e 'require("node:fs").writeFileSync("node_modules/.dashboard-dependencies", process.env.DEPLOY_DEPENDENCY_KEY + "\n")'
else
  echo "Dependencies unchanged; keeping node_modules."
fi

echo "3. Building Next.js in a new release directory..."
case "${DASHBOARD_BUILD_ENGINE:-webpack}" in
  webpack) build_script=build ;;
  turbopack) build_script=build:turbo ;;
  *) echo "DASHBOARD_BUILD_ENGINE must be webpack or turbopack." >&2; exit 1 ;;
esac
build_dir=".next-release-${commit:0:7}-$(date +%s)-$$"
test ! -e "$build_dir"
NEXT_DIST_DIR="$build_dir" npm run "$build_script"
test -s "$build_dir/BUILD_ID"
mkdir -p "$build_dir/planner"
cp -R scripts/script-lab/agents "$build_dir/planner/"
cp scripts/script-lab/ai-video.py "$build_dir/planner/"
printf '%s\n' "$commit" > "$build_dir/DEPLOY_COMMIT"

echo "4. Restarting application..."
NEXT_DIST_DIR="$build_dir" SCRIPT_LAB_PLANNER_ENTRY="$PWD/$build_dir/planner/ai-video.py" pm2 restart emw3-dashboard --update-env

echo "5. Checking application and pruning old builds..."
healthy=0
for attempt in $(seq 1 25); do
  status=$(curl -s --max-time 3 -o /dev/null -w '%{http_code}' "${DEPLOY_HEALTH_URL:-http://127.0.0.1:3000/bluevua/testing}" || true)
  if [[ "$status" == 200 || "$status" == 307 ]]; then
    healthy=1
    break
  fi
  sleep 2
done
if [[ "$healthy" != 1 ]]; then
  echo "Application health check failed. Existing build directories were preserved." >&2
  exit 1
fi
echo "6. Synchronizing installed Dashboard schedules and failure alerts..."
bash scripts/sync-dashboard-schedules.sh
pm2 save
node scripts/prune-release-builds.mjs "$build_dir"
echo "=== Deployment completed ==="
pm2 status
