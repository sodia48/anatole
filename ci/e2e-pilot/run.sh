#!/usr/bin/env bash
# Linux pilot, standard hosted runner only. No checkout credentials enter either container.
set -euo pipefail
: "${PILOT_SHA:?}" "${PILOT_RUN:?}" "${PILOT_GROUP:?}" "${RUNNER_TEMP:?}" "${pythonLocation:?}"
[[ "$PILOT_GROUP" =~ ^[12]$ && "$PILOT_RUN" =~ ^[0-9]+-1$ && "$PILOT_SHA" == "$(git rev-parse HEAD)" ]]
[[ "$(id -u)" = 1001 ]]
[[ "$(git rev-parse HEAD^)" == ddff786fa07c22aecec04f09d24c7462b14ccbbf ]]
python3 -IB ci/e2e-pilot/scope.py
git diff --quiet HEAD^ HEAD -- . ':(exclude)ci/e2e-pilot/**' ':(exclude).github/workflows/parallel-pilot.yml' ':(exclude)vercel.json' ':(exclude)apps/web/vercel.json'
image=mcr.microsoft.com/playwright:v1.62.0-noble
nodehome=$(dirname "$(dirname "$(realpath "$(command -v node)")")")
work=$(mktemp -d "$RUNNER_TEMP/isolated.XXXXXX")
out="$RUNNER_TEMP/proof"
[[ ! -e "$out" && ! -L "$out" ]]
stage=$(mktemp -d "$RUNNER_TEMP/parts.XXXXXXXX")
mkdir "$stage/ledger" "$stage/report"
phase=prepare
start=$SECONDS
timing() {
  printf 'pilot_phase %s rc=%s elapsed_s=%s\n' "$phase" "$1" "$((SECONDS-start))"
}
advance() {
  timing 0
  phase=$1
  start=$SECONDS
}
finish() {
  local rc=$?
  trap - EXIT
  timing "$rc"
  if ((rc != 0)) && [[ "$phase" == isolated && ! -e "$stage/ledger/report.json" && ! -e "$out" ]]; then
    # Failed run only. This command cannot create a receipt or turn failure into success.
    python -IB ci/e2e-pilot/pilot.py rescue "$PILOT_GROUP" "$stage" "$out" "$work/test-results/fixed-income" ||
      printf 'pilot_rescue unavailable\n'
  fi
  exit "$rc"
}
trap finish EXIT
git archive HEAD | tar -x -C "$work"
opts=(--rm --user 1001 --cap-drop ALL --security-opt=no-new-privileges --workdir /work
      -v "$work:/work" -v "$nodehome:/node:ro" -v "$pythonLocation:$pythonLocation:ro"
      -e "LD_LIBRARY_PATH=$pythonLocation/lib"
      -e "PATH=/work/.venv/bin:/work/.tools/node_modules/.bin:/node/bin:$pythonLocation/bin:/usr/local/bin:/usr/bin:/bin"
      -e HOME=/work/.home -e CI=true -e NEXT_TELEMETRY_DISABLED=1 -e MARKET_DATA_PROVIDER=demo)
# Install pinned tools and the ordinary dependency graph only. No test, SSR build or service at this step.
advance image-and-dependencies
docker run "${opts[@]}" "$image" bash -euc '
  mkdir -p "$HOME"
  python -m venv .venv
  .venv/bin/python -I -c "import pathlib,tomllib; config=tomllib.loads(pathlib.Path(\"apps/api/pyproject.toml\").read_text()); project=config[\"project\"]; print(*config[\"build-system\"][\"requires\"], *project[\"dependencies\"], *project[\"optional-dependencies\"][\"dev\"], sep=\"\\n\")" > .home/deps
  .venv/bin/python -m pip wheel --wheel-dir=.home/wheels -r .home/deps
  npm install --prefix .tools --ignore-scripts --no-fund --no-audit pnpm@10.14.0
  test "$(pnpm --version)" = 10.14.0
  pnpm fetch --frozen-lockfile --ignore-scripts
'
# Build, API, Next TLS, browsers and (only in group 1) fixed income share this isolated loopback.
# Do not set PLAYWRIGHT_BASE_URL: that would bypass the normal production-cookie harness.
advance isolated
docker run "${opts[@]}" --network none --shm-size=1g -v "$stage:/proof" \
  -e PILOT_SHA -e PILOT_RUN -e PILOT_GROUP -e PILOT_OFFLINE=yes \
  -e NO_PROXY=127.0.0.1,localhost -e EXPO_OFFLINE=1 "$image" bash -euc '
  test "$(ls /sys/class/net)" = lo
  install_start=$SECONDS
  .venv/bin/python -m pip install --no-index --find-links=.home/wheels -r .home/deps
  .venv/bin/python -m pip install --no-index --no-build-isolation --find-links=.home/wheels -e "apps/api[dev]"
  .venv/bin/python -m pip check
  pnpm install --offline --frozen-lockfile
  test "$(pnpm exec playwright --version)" = "Version 1.62.0"
  echo "pilot_phase offline-install elapsed_s=$((SECONDS-install_start))"
  python -B ci/e2e-pilot/pilot.py run "$PILOT_GROUP" /proof/ledger
'
# Only a complete, verified and bounded tree can appear in the upload path.
advance publish-local
python -IB ci/e2e-pilot/pilot.py promote "$PILOT_GROUP" "$stage" "$out"
