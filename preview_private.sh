#!/bin/bash
# Preview-only. Private build dir, never the shared fast_deploy. No production branch.
set -euo pipefail
cd /workspace/wx-models-site
. qa_guards/guard_lock.sh
SRC=tide_note_details_mock_20261115
P=fd_tide_note_details_mock_20261115
LOG=/workspace/tide_note_details_mock_20261115/preview_deploy.log
mkdir -p /workspace/tide_note_details_mock_20261115
export XDG_CACHE_HOME=/tmp/wrangler-cache-ntd
export npm_config_cache=/tmp/npm-cache-ntd
mkdir -p "$XDG_CACHE_HOME" "$npm_config_cache" /tmp/wrangler-home-ntd
export WRANGLER_HOME=/tmp/wrangler-home-ntd

grep -q '^\*\*HOLDER:\*\* FREE' DEPLOY_LOCK.md || { echo "DEPLOY_LOCK held: $(grep -m1 HOLDER DEPLOY_LOCK.md)"; exit 1; }
GUARD_LOCK_WAIT=1800 guard_lock_acquire "preview_private.sh $SRC (note details mock, preview only)" || exit 75
[ -z "$(git -C $SRC status --porcelain --untracked-files=no)" ] || { echo "uncommitted changes"; exit 1; }
C=$(git -C $SRC rev-parse HEAD); SHORT=${C:0:7}
TOKEN=$(git -C $SRC show $C:tools/fast/site/tide/index.html | grep -o 'tide\.js?v=[^"]*' | head -1 | cut -d= -f2)
echo "commit $C token $TOKEN" | tee "$LOG"

if [ ! -d "$P" ]; then
  cp -a fd_tide_daily_ssta_20261115 "$P"
fi
rm -rf "$P/site" "$P/functions"
mkdir -p "$P/site/fonts"
cp -a "$SRC/tools/fast/site/." "$P/site/"
cp -r "$SRC/tools/fast/functions" "$P/functions"
cp -a fd_tide_daily_ssta_20261115/site/fonts/Montserrat-sub.woff2 "$P/site/fonts/"
diff -rq -x fonts "$P/site" "$SRC/tools/fast/site" >/dev/null || { echo "private site differs from SRC"; exit 1; }

BR="pv-$SHORT"
CANON_BEFORE=$(curl -s -H "Authorization: Bearer $CF_PAGES_KEY" \
  https://api.cloudflare.com/client/v4/accounts/d57668772e9bfaf7be66a245e3a02ab5/pages/projects/wx-forecast-maps \
  | python3 -c "import json,sys; r=json.load(sys.stdin)['result']; print(r['canonical_deployment']['id'])")
echo "canonical before $CANON_BEFORE" | tee -a "$LOG"

set +e
(cd "$P" && OBS_SRC=../live_main/web/forecast/obs OLD_SRC=../live_main/web/forecast bash build.sh >/dev/null && rm -rf public/pdata && \
  CLOUDFLARE_API_TOKEN="$CF_PAGES_KEY" CLOUDFLARE_ACCOUNT_ID=d57668772e9bfaf7be66a245e3a02ab5 \
  npx wrangler pages deploy public --project-name=wx-forecast-maps --branch="$BR" --commit-hash="$C" --commit-dirty=true) \
  2>&1 | tee -a "$LOG"
WR_EC=${PIPESTATUS[0]}
set -e
diff -rq -x fonts "$P/site" "$SRC/tools/fast/site" >/dev/null || { echo "private site changed during build"; exit 1; }

PV=$(grep -o "https://[0-9a-f]*\.wx-forecast-maps.pages.dev" "$LOG" | tail -1 || true)
if [ -z "$PV" ]; then
  PV=$(curl -s -H "Authorization: Bearer $CF_PAGES_KEY" \
    "https://api.cloudflare.com/client/v4/accounts/d57668772e9bfaf7be66a245e3a02ab5/pages/projects/wx-forecast-maps/deployments?per_page=8" \
    | python3 -c "import json,sys; br='$BR'
for d in json.load(sys.stdin).get('result') or []:
    meta=(d.get('deployment_trigger') or {}).get('metadata') or {}
    if meta.get('branch')==br and (d.get('latest_stage') or {}).get('status')=='success':
        print(d.get('url') or ''); break")
fi
[ -n "$PV" ] || { echo "preview deploy failed (wrangler exit $WR_EC, no URL)"; exit 1; }

H=(-H "CF-Access-Client-Id: $CF_ACCESS_CLIENT_ID" -H "CF-Access-Client-Secret: $CF_ACCESS_CLIENT_SECRET")
TT=""
for i in 1 2 3 4 5 6 7 8; do
  TT=$(curl -s "${H[@]}" "$PV/tide/" | grep -o 'tide\.js?v=[^"]*' | head -1 | cut -d= -f2 || true)
  [ "$TT" = "$TOKEN" ] && break
  sleep 3
done
CANON_AFTER=$(curl -s -H "Authorization: Bearer $CF_PAGES_KEY" \
  https://api.cloudflare.com/client/v4/accounts/d57668772e9bfaf7be66a245e3a02ab5/pages/projects/wx-forecast-maps \
  | python3 -c "import json,sys; r=json.load(sys.stdin)['result']; print(r['canonical_deployment']['id'])")
echo "PREVIEW_READY $PV alias https://$BR.wx-forecast-maps.pages.dev commit $SHORT tide=$TT (want $TOKEN) canonical $CANON_BEFORE -> $CANON_AFTER wrangler_ec=$WR_EC" | tee -a "$LOG"
[ "$TT" = "$TOKEN" ] || { echo "token mismatch"; exit 1; }
[ "$CANON_AFTER" = "$CANON_BEFORE" ] || { echo "ERROR: canonical production deployment changed"; exit 1; }
echo "canonical production unchanged: $CANON_AFTER"
