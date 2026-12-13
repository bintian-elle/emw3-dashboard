# Deployment performance

Dashboard changes are made and verified locally, committed and pushed to
`main`, then deployed on EC2 from that exact GitHub commit. Releases record
the full commit in `DEPLOY_COMMIT` next to the Next.js build.

Dashboard schedule definitions live in `ops/` and their application code lives
under `scripts/`. After pushing to GitHub `main`, synchronize the EC2 checkout
at `/home/ubuntu/work/bintian/emw3-dashboard`. Point installed service commands
at scripts in that checkout and enable timers only after deployment validation.
Register each new timer in
`scripts/sync-dashboard-schedules.sh` so deployment can update an installed
unit. Keep credentials, data, logs, and machine dependencies outside Git.
Independent Slack reports use the separate `slack-ads-report` repository.

The deployment volume is now 16 GiB, but the host still has about 2 GiB RAM
and no swap. Keep Webpack memory optimizations; do not assume disk expansion
fixes the previous Turbopack process termination.

- Each deployment builds in a new release directory. After PM2 starts the new
  release and the HTTP health check passes, the deployment removes unreferenced
  older build directories. One Dashboard build remains active between deployments.
- deploy.sh runs npm ci only when package manifests, .npmrc, Node version,
  platform/architecture, or relevant environment inputs change (or the stamp
  is absent). The first deployment installs once to establish the stamp.
- A lock prevents concurrent deployments. Build failures do not run PM2 restart.
- Each deployment also compares and synchronizes installed Dashboard schedule
  units, reloads systemd, restarts changed active timers, and checks their next
  run. Existing host drop-ins and enabled/disabled states are preserved; changed
  units are backed up. Scheduled failure notifications use the existing private
  AI Bluevua bot. A requested one-day report skip can be supplied through
  `CONTENT_TESTING_SKIP_REPORT_DAY=YYYY-MM-DD` during deployment.
- FORCE_INSTALL=1 ./deploy.sh forces a dependency reinstall if needed.
- npm run clean:build-cache manually clears the disposable Next build cache.
- npm run build:turbo is available for controlled testing on a sufficiently
  provisioned host; the normal deployment command remains Webpack.
- Security auditing is separate from the hot deployment path: use npm audit.

The tracked script was deployed on 2026-09-29 after preserving the previous
server-only script under .git/deploy.sh.pre-67476b0. The current version uses a
separate build directory so the active release remains available during compilation.

Production validation: dependency reuse succeeded. Enabling the filesystem cache
caused a kernel OOM kill on the 1.9 GiB/no-swap instance, including a retry with
reduced cache generations and a 768 MiB Node heap. The production environment now
sets NEXT_DISABLE_BUILD_CACHE=true. With cache disabled, compilation succeeded in
71 seconds and TypeScript in 8.2 seconds; these are stage times, not total deploy
time. No warm-cache speed improvement is claimed on this host. The default cache
configuration remains available for hosts with sufficient memory.
