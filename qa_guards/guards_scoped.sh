#!/bin/bash
# Change-scoped deploy guards (Benjamin 2026-11-05 option 3 / t2517s9586).
# Diffs SRC at commit C against PROD_C (current production tip) and runs only the
# guards that match touched files. Used by deploy_prod_src.sh (scoped default).
#
# Required env: SRC, C
# Preview also needs: PV
# Prod smoke needs: PREV (rollback id), CF_PAGES_KEY
# Optional:     PROD_C          production git tip (default: C^)
#               GX_PHASE        preview|preview_smoke|prod_smoke|prod_scoped|plan  (default preview; preview_smoke + prod_scoped = ship-first SMALL path)
#               SCOPED_DRY_RUN=1  print plan only
#
# Preview: file→guard map (refresh/layout/pass as needed), serial only.
# Prod (scoped): refresh @1920 map cases only (= quick smoke); rollback on fail.
# Never parallelize guards on this box. Exit 2 = preview fail; exit 3 = prod fail+rollback.
#
# 11-05 speedups (Benjamin t2524u): (1) baseline vs live: a failing guard is re-checked against the live production deployment
# (or a nightly baseline < 12 h old taken on that same deployment); failures production already has are KNOWN and do not block,
# only NEW ones block. Pass chart 3 in/hr + 12 in/6h floors (and chart-not-drawn / MG_FLOORS mismatch / crashes) ALWAYS block.
# (2) fastest first, stop on the first new failure: pass chart -> layout map @1920 -> rest of the scoped layout -> refresh.
# (4) one-at-a-time lock (guard_lock.sh). Same guards, same groups, same sizes, same assertions as before; only order + blocking.
# 11-21 speed plan (Benjamin t3310s13260, GUARD_SPEED_PLAN_20261121.md): (A) a PASSING full preview run writes a verification record
# (verify_record.py) that a ship of the same commit + staged hash + production + plan + guard code reuses for 12 h; (B) outside data
# (NOAA STAR / CO-OPS / STOFS / GitHub tide archive) goes through upstream_cache.py in "saved" mode here (nightly stays live);
# (F) the full tides guard runs only on tide-related changes, every other ship runs the ~20 s tides smoke; every step's time is
# recorded (guard_timing.py) and the ship report flags guards over their declared limit (guard_registry.json, GUARD_RULES.md).
set -euo pipefail
. /workspace/wx-models-site/qa_guards/guard_lock.sh

RQA="${GX_RQA:-python3 /workspace/studio_refresh_qa/refresh_test.py}"
LQA="${GX_LQA:-python3 /workspace/studio_refresh_qa/layout_test.py}"
PQA="${GX_PQA:-python3 /workspace/wx-models-site/qa_guards/pass_chart_guard.py}"
BLP="${GX_BASELINE_PY:-python3 /workspace/wx-models-site/qa_guards/baseline.py}"
GX_LOG=/workspace/studio_refresh_qa
PHASE="${GX_PHASE:-preview}"
DRY="${SCOPED_DRY_RUN:-0}"
export GX_UPSTREAM="${GX_UPSTREAM:-saved}"   # plan B: ship-path guards use saved copies of outside data (nightly: live)
TIMING_PY="python3 /workspace/wx-models-site/qa_guards/guard_timing.py"

: "${SRC:?set SRC=path/to/repo}"
: "${C:?set C=commit}"

REPO="$SRC"
if [ ! -d "$REPO/.git" ] && [ ! -f "$REPO/.git" ]; then
  if [ -d "/workspace/wx-models-site/$SRC/.git" ] || [ -f "/workspace/wx-models-site/$SRC/.git" ]; then
    REPO="/workspace/wx-models-site/$SRC"
  fi
fi
PROD_C="${PROD_C:-}"
if [ -n "$PROD_C" ] && ! git -C "$REPO" cat-file -e "${PROD_C}^{commit}" 2>/dev/null; then
  # 11-05: never let an unknown PROD_C turn into an empty diff (= silent drop to a smoke-only set)
  echo "guards_scoped: PROD_C=$PROD_C is not a commit in $REPO — refusing (set PROD_C to the production tip or its local pointer)" >&2
  exit 2
fi
if [ -z "$PROD_C" ]; then
  echo "guards_scoped: WARNING PROD_C not set — using C^ (only right for a single-commit ship)" >&2
  if git -C "$REPO" rev-parse --verify "${C}^" >/dev/null 2>&1; then
    PROD_C=$(git -C "$REPO" rev-parse "${C}^")
  else
    echo "guards_scoped: set PROD_C= (could not resolve ${C}^)" >&2
    exit 2
  fi
fi

mapfile -t FILES < <(git -C "$REPO" diff --name-only "$PROD_C" "$C" | sed '/^$/d' | sort -u)

NEED_REFRESH=0; NEED_LAYOUT=0; NEED_PASS=0; NEED_PASS_SMOKE=0; NEED_STUDIO_DRAG=0; NEED_SAT_TILE=0; NEED_SAT_SYNC=0; NEED_LABEL_SHARP=0; NEED_TIDE=0; NEED_TIDE_SMOKE=0; NEED_PASS_STYLE=0; NEED_SAT_LINES=0; NEED_SAT_EDGE=0; NEED_STUDIO_ALIGN=0; NEED_TIDE_FRESH=0; NEED_READOUT_CREDIT=0
NEED_ZOOM_TOWNS=1   # 12-18 t4205u: Zoomable town / pass label guard on every deploy
NEED_DROPDOWNS=0
NEED_DEFAULT_ZOOMABLE=1   # 01-02-2027: new tabs open Zoomable on desktop and iPhone; every deploy
NEED_SCRUB_SMOOTH=1   # 12-26: smooth arrow-key hold & hour-scrubber drag guard on every deploy
NEED_SOCIAL_PHONE=0   # 01-01-2027: Social loop maker phone guard, on when Social or Studio files change
NEED_TOWN_GEO=0   # 11-28 t3440u: town labels vs geography / data / basemap, every model + Studio (town_anchor_guard.py)
REFRESH_GROUPS=()
LAYOUT_GROUPS=()
REFRESH_SIZES="1920x1080"
LAYOUT_SIZES="1920x1080"

add_rg() {
  local g
  for g in "$@"; do
    case " ${REFRESH_GROUPS[*]-} " in *" $g "*) ;; *) REFRESH_GROUPS+=("$g");; esac
  done
  NEED_REFRESH=1
}
add_lg() {
  local g
  for g in "$@"; do
    case " ${LAYOUT_GROUPS[*]-} " in *" $g "*) ;; *) LAYOUT_GROUPS+=("$g");; esac
  done
  NEED_LAYOUT=1
}

classify() {
  local f="$1" b
  b=$(basename "$f")
  case "$b" in
    social.js|social.html|socialloop.js|studio.js|studio.html)
      NEED_SOCIAL_PHONE=1 ;;
  esac
  case "$b" in
    dropdowns.js|viewer.js|index.html|studio.js|studio.html|wamaps.js|wamaps.html|meteograms.js|meteograms.html|social.js|socialloop.js|social.html|tide.js)
      NEED_DROPDOWNS=1 ;;
  esac
  case "$b" in
    studio.js|studio.html)
      add_rg map quick mg
      add_lg map mg pass obs alert wafc
      NEED_STUDIO_DRAG=1
      NEED_STUDIO_ALIGN=1
      NEED_LABEL_SHARP=1
      NEED_TIDE=1
      NEED_SAT_LINES=1   # 11-23 t3327u: Studio Same-as-map views must keep their satellite line overlay
      NEED_TOWN_GEO=1
      NEED_READOUT_CREDIT=1   # 11-28 t3444u: peak gust / data readout vs Studio credits
      ;;
    viewer.js|index.html)
      if echo "$f" | grep -Eq '(^|/)site/tide/'; then NEED_TIDE=1; add_rg map; return; fi
      add_rg map coast main
      add_lg map
      NEED_PASS=1
      NEED_LABEL_SHARP=1
      NEED_TIDE=1
      NEED_TOWN_GEO=1
      NEED_READOUT_CREDIT=1   # 11-28 t3444u: regular page + Studio share viewer.js peak/credit layout
      ;;
    meteograms.js|meteograms.html|pass_style_test.js)
      NEED_PASS=1
      NEED_PASS_STYLE=1
      ;;
    wamaps.js|wamaps.html)
      add_rg wafc
      add_lg wafc
      NEED_LABEL_SHARP=1
      ;;
    labels_*.json|towns_*.png|base_*.png|lut_*.bin|manifest*.json|fast_encode.py|studio_views.py|export_town_labels.py|wawide_small_towns*.py|publish_static.py)
      NEED_LABEL_SHARP=1
      NEED_TOWN_GEO=1   # 11-28: label / basemap / LUT / manifest / encoder changes re-prove labels, coast and data line up
      ;;
    stormfind.js)
      add_rg alert
      add_lg alert
      ;;
    *)
      if echo "$f" | grep -Eq '(^|/)site/tide/|tide_viewer'; then
        # 11-14 Tides page (tide/) — own guard (tide_viewer_guard.py) + map refresh smoke
        NEED_TIDE=1; NEED_TIDE_FRESH=1; add_rg map
      elif echo "$f" | grep -Eqi '(^|/)(obs|slayers)/|obs_'; then
        add_rg obs; add_lg obs
        NEED_STUDIO_DRAG=1
        NEED_SAT_TILE=1
        NEED_SAT_SYNC=1   # 11-17 t3205u: every satellite-touching change proves all drawn layers share one frame time
        NEED_SAT_LINES=1  # 11-23 t3327u: no satellite view may lose its map-line overlay (Hawaii / Alaska / eastern US)
        NEED_SAT_EDGE=1   # 12-04 t3580u: no satellite view may show a stretched far-east / limb picture (streaks, blocks) in any band
      elif echo "$f" | grep -Eqi 'alert'; then
        add_rg alert; add_lg alert
        NEED_STUDIO_ALIGN=1
      elif echo "$f" | grep -Eqi 'wamaps|wafc|wa_maps'; then
        add_rg wafc; add_lg wafc
      elif echo "$f" | grep -Eqi '\.css$|/brand/|frame|chrome'; then
        add_lg map mg pass obs alert wafc
      elif echo "$f" | grep -Eqi 'coast'; then
        add_rg map coast; add_lg map
      elif echo "$f" | grep -Eqi 'pass|meteogram'; then
        NEED_PASS=1
        NEED_PASS_STYLE=1
        add_rg mg; add_lg pass mg
      else
        # unknown/other → refresh@1920 + layout@1920 + pass smoke
        add_rg map
        add_lg map
        NEED_PASS_SMOKE=1
      fi
      ;;
  esac
}

if [ ${#FILES[@]} -eq 0 ]; then
  echo "guards_scoped: empty diff $PROD_C..$C — quick map smoke"
  add_rg map
  NEED_PASS_SMOKE=1
else
  for f in "${FILES[@]}"; do classify "$f"; done
fi

# 11-14: the Tides guard runs whenever the commit being shipped has the Tides page (a commit without it cannot be checked by it).
# A commit that removes it while production has it still runs the guard (and fails), so the page cannot silently disappear.
if git -C "$REPO" cat-file -e "$PROD_C:tools/fast/site/tide/tide.js" 2>/dev/null && ! git -C "$REPO" cat-file -e "$C:tools/fast/site/tide/tide.js" 2>/dev/null; then NEED_TIDE=1; fi
if [ "$NEED_TIDE" = 1 ] && ! git -C "$REPO" cat-file -e "$C:tools/fast/site/tide/tide.js" 2>/dev/null && ! git -C "$REPO" cat-file -e "$PROD_C:tools/fast/site/tide/tide.js" 2>/dev/null; then NEED_TIDE=0; fi
# 11-14 rule changed 11-21 (plan F, Benjamin t3310s13260): once Tides is in production, a ship that still has the page and did not
# touch tide code (tide/*, viewer.js/index.html, studio.js/studio.html = the classify() map above) runs the ~20 s tides smoke
# (page loads, chart painted, no errors, Studio Tides frame present). The full tides guard still runs nightly and on tide changes.
if [ "$NEED_TIDE" = 0 ] && git -C "$REPO" cat-file -e "$PROD_C:tools/fast/site/tide/tide.js" 2>/dev/null && git -C "$REPO" cat-file -e "$C:tools/fast/site/tide/tide.js" 2>/dev/null; then NEED_TIDE_SMOKE=1; fi
# 12-29 trim (Benjamin approved 7:39 PM PT 12-29-26): plan F as written above. viewer.js / index.html / studio.js / studio.html are shared
# by every product, so classify() no longer makes them tide changes by themselves: the full tides guard runs only when tide code itself
# changed (site/tide/*, tide viewer code, or tide code inside those shared files, judged from the diff content by trim_classify.py).
# Otherwise the ~20 s tides smoke runs. If the classifier cannot tell, it answers full.
TRIM_CLS=$(python3 /workspace/wx-models-site/qa_guards/trim_classify.py "$REPO" "$PROD_C" "$C" 2>/dev/null || printf 'TIDE full classifier error\nZOOM full classifier error\n')
TIDE_KIND=$(printf '%s\n' "$TRIM_CLS" | awk '$1=="TIDE"{print $2; exit}'); ZOOM_KIND=$(printf '%s\n' "$TRIM_CLS" | awk '$1=="ZOOM"{print $2; exit}')
TIDE_WHY=$(printf '%s\n' "$TRIM_CLS" | sed -n 's/^TIDE [a-z]* //p' | head -1); ZOOM_WHY=$(printf '%s\n' "$TRIM_CLS" | sed -n 's/^ZOOM [a-z]* //p' | head -1)
if [ "$TIDE_KIND" != smoke ]; then
  :   # tide code changed (or unknown): keep whatever classify() decided (full tides guard when the page exists)
else
  TIDE_FILE_CHANGE=0
  for f in "${FILES[@]}"; do echo "$f" | grep -Eq '(^|/)site/tide/|tide_viewer' && TIDE_FILE_CHANGE=1; done
  if [ "$TIDE_FILE_CHANGE" = 0 ] && [ "$NEED_TIDE" = 1 ]; then
    # NEED_TIDE came only from shared files; keep it if the Tides page was removed (that must still fail the full guard)
    if git -C "$REPO" cat-file -e "$PROD_C:tools/fast/site/tide/tide.js" 2>/dev/null && ! git -C "$REPO" cat-file -e "$C:tools/fast/site/tide/tide.js" 2>/dev/null; then :
    else NEED_TIDE=0; fi
  fi
fi
if [ "$NEED_TIDE" = 0 ] && [ "$NEED_TIDE_SMOKE" = 0 ] && git -C "$REPO" cat-file -e "$PROD_C:tools/fast/site/tide/tide.js" 2>/dev/null && git -C "$REPO" cat-file -e "$C:tools/fast/site/tide/tide.js" 2>/dev/null; then NEED_TIDE_SMOKE=1; fi
ZOOM_SHORT=1; [ "$ZOOM_KIND" = short ] || ZOOM_SHORT=0   # 12-29 trim: short Zoomable label guard unless label / Zoomable code changed
NEED_PROD_LIVE_SMOKE=0
# Chart code touch always forces real (non-smoke) pass chart — never skip floors.
if [ "$NEED_PASS" = 1 ]; then
  NEED_PASS_SMOKE=0
fi

rg_csv=$(IFS=,; echo "${REFRESH_GROUPS[*]-}")
lg_csv=$(IFS=,; echo "${LAYOUT_GROUPS[*]-}")

case "$PHASE" in
  prod_smoke)
    URL="https://wx-forecast-maps.pages.dev"; SUF=prod
    # Scoped post-ship: refresh @1920 map only (ignore broader preview set)
    NEED_REFRESH=1; REFRESH_GROUPS=(map); rg_csv=map; REFRESH_SIZES="1920x1080"
    NEED_LAYOUT=0; NEED_PASS=0; NEED_PASS_SMOKE=0; NEED_STUDIO_DRAG=0; NEED_LABEL_SHARP=0; NEED_TIDE=0; NEED_TIDE_SMOKE=0; NEED_PASS_STYLE=0; NEED_SAT_SYNC=0; NEED_SAT_LINES=0; NEED_SAT_EDGE=0; NEED_STUDIO_ALIGN=0; NEED_TIDE_FRESH=0; NEED_READOUT_CREDIT=0
    # 12-29 trim (Benjamin approved 7:39 PM PT 12-29-26, "Replace the after-live label reruns with a quick check"): the post-live reruns of
    # dropdowns, town labels vs geography, Studio label units and the Zoomable town / pass labels guard are replaced by the 1-2 min
    # production live smoke (prod_live_smoke.py: new viewer token served, map page + Studio load and paint a map with data, no errors).
    # Rollback on a smoke failure is the same fail_prod path as before. Refresh map @1920 and smooth scrubbing on production are unchanged.
    NEED_DROPDOWNS=0; NEED_TOWN_GEO=0; NEED_ZOOM_TOWNS=0
    NEED_PROD_LIVE_SMOKE=1
    ;;
  prod)
    # legacy alias → same as prod_smoke for scoped
    URL="https://wx-forecast-maps.pages.dev"; SUF=prod
    NEED_REFRESH=1; REFRESH_GROUPS=(map); rg_csv=map; REFRESH_SIZES="1920x1080"
    NEED_LAYOUT=0; NEED_PASS=0; NEED_PASS_SMOKE=0
    ;;
  plan)
    URL="${PV:-https://example.invalid}"; SUF=plan
    ;;
  preview_smoke)
    # 11-05 ship-first for SMALL changes (Benjamin 4:24 PM): only the ~1 min map-loads check on the preview before shipping
    # (layout map @1920, one product per model: every model's map loads, frames in place, no console errors).
    : "${PV:?set PV=preview url}"; URL="$PV"; SUF=preview
    NEED_REFRESH=0; NEED_PASS=0; NEED_PASS_SMOKE=0; NEED_LAYOUT=1; LAYOUT_GROUPS=(map); lg_csv=map
    NEED_READOUT_CREDIT=0
    ;;
  prod_scoped)
    # 11-05 ship-first for SMALL changes: the full scoped set runs on production right after the ship (baseline = PREV,
    # rollback on any NEW failure). The refresh map @1920 smoke is always part of it.
    URL="https://wx-forecast-maps.pages.dev"; SUF=prod
    add_rg map; rg_csv=$(IFS=,; echo "${REFRESH_GROUPS[*]-}")
    ;;
  *)
    : "${PV:?set PV=preview url}"
    URL="$PV"; SUF=preview
    ;;
esac

PLAN_FILE="${GX_PLAN_OUT:-$GX_LOG/plan_${C:0:7}_${PHASE}.txt}"
{
echo "=== guards_scoped plan ($PHASE) ==="
echo "repo: $REPO"
echo "diff: $(git -C "$REPO" rev-parse --short "$PROD_C" 2>/dev/null || echo "$PROD_C")..$(git -C "$REPO" rev-parse --short "$C" 2>/dev/null || echo "$C")"
echo "files (${#FILES[@]}):"
if [ ${#FILES[@]} -gt 0 ]; then printf '  %s\n' "${FILES[@]}"; else echo "  (none)"; fi
echo "refresh: $NEED_REFRESH groups=${rg_csv:--} sizes=$REFRESH_SIZES"
echo "layout:  $NEED_LAYOUT groups=${lg_csv:--} sizes=$LAYOUT_SIZES one_prod=1"
echo "pass:    full=$NEED_PASS smoke=$NEED_PASS_SMOKE"
echo "studio_drag: $NEED_STUDIO_DRAG"
echo "sat_tile: $NEED_SAT_TILE"
echo "sat_sync: $NEED_SAT_SYNC"
echo "sat_lines: $NEED_SAT_LINES"
echo "sat_edge: $NEED_SAT_EDGE"
echo "label_sharp: $NEED_LABEL_SHARP"
echo "tide: $NEED_TIDE"
echo "tide_smoke: $NEED_TIDE_SMOKE"
echo "pass_style: $NEED_PASS_STYLE"
echo "studio_align: $NEED_STUDIO_ALIGN"
echo "tide_fresh: $NEED_TIDE_FRESH"
echo "town_geo: $NEED_TOWN_GEO${TOWN_GEO_MODELS:+ models=$TOWN_GEO_MODELS}"
echo "readout_credits: $NEED_READOUT_CREDIT"
echo "dropdowns: $NEED_DROPDOWNS"
echo "zoom_towns: $NEED_ZOOM_TOWNS mode=$([ "$ZOOM_SHORT" = 1 ] && echo short || echo full) ($ZOOM_WHY)"
echo "tide_class: ${TIDE_KIND:-full} ($TIDE_WHY)"
echo "prod_live_smoke: $NEED_PROD_LIVE_SMOKE"
echo "default_zoomable: $NEED_DEFAULT_ZOOMABLE"
echo "url: $URL"
echo "==============================="
} | tee "$PLAN_FILE"

if [ "$DRY" = 1 ] || [ "$PHASE" = plan ]; then
  exit 0
fi

BASELINE_DIR=$GX_LOG/baseline_runs; mkdir -p "$BASELINE_DIR"
STAMP=$(date +%Y%m%d_%H%M%S)
CF_API=https://api.cloudflare.com/client/v4/accounts/d57668772e9bfaf7be66a245e3a02ab5/pages/projects/wx-forecast-maps
# Baseline = the production deployment that was live before this change: current canonical (preview phase) or PREV (prod smoke).
if [ "$PHASE" = prod_smoke ] || [ "$PHASE" = prod ] || [ "$PHASE" = prod_scoped ]; then BASE_ID="${PREV:-}"
else BASE_ID="${BASE_ID:-$(curl -s -H "Authorization: Bearer ${CF_PAGES_KEY:-}" $CF_API | python3 -c "import json,sys;print(json.load(sys.stdin)['result']['canonical_deployment']['id'])" 2>/dev/null || true)}"; fi
if [ -n "$BASE_ID" ]; then BASE_URL="https://${BASE_ID:0:8}.wx-forecast-maps.pages.dev"; else BASE_URL=""; fi
export BASE_ID BASE_URL
echo "baseline: production deployment ${BASE_ID:-UNKNOWN} ${BASE_URL:-(none: every failure will count as NEW)}"
STATUS_LINES="$GX_LOG/guards_${SUF}_scoped_${STAMP}.steps"; : > "$STATUS_LINES"
[ -n "${GX_STEPS_OUT:-}" ] && : > "$GX_STEPS_OUT"
step_note(){ echo "$1" >> "$STATUS_LINES"; [ -n "${GX_STEPS_OUT:-}" ] && echo "$1" >> "$GX_STEPS_OUT" || true; }

fail_preview() {
  echo "$1 FAILED ON PREVIEW (new failure) - not deploying. See $2"
  grep -E "^FAIL|FAILS|pass_chart_guard" "$2" || true
  exit 2
}
fail_prod() {
  echo "$1 FAILED ON PRODUCTION (new failure) - rolling back to ${PREV:-unknown}. See $2"
  grep -E "^FAIL|FAILS|pass_chart_guard" "$2" || true
  if [ -n "${PREV:-}" ] && [ -n "${CF_PAGES_KEY:-}" ]; then
    curl -s -X POST -H "Authorization: Bearer $CF_PAGES_KEY" \
      "https://api.cloudflare.com/client/v4/accounts/d57668772e9bfaf7be66a245e3a02ab5/pages/projects/wx-forecast-maps/deployments/$PREV/rollback" \
      | python3 -c "import json,sys;r=json.load(sys.stdin);print('rolled back:',r.get('success'),(r.get('result') or {}).get('id'))"
  fi
  exit 3
}

# run_step NAME GUARDKEY[:TIMEKEY] LOG -- cmd... (cmd gets "<url>" substituted for @URL@)
# GUARDKEY = baseline key (nightly-pick); TIMEKEY (default GUARDKEY) = guard_registry.json entry whose limit_s applies.
run_step() {
  local name="$1" gkey="${2%%:*}" tkey="${2#*:}" log="$3"; shift 3
  local cmd=("$@") c=() t0 rc el json="${log%.log}.json"
  for a in "${cmd[@]}"; do c+=("${a//@URL@/$URL}"); done
  echo "$name: $URL"; t0=$(date +%s)
  rm -f "$json"; set +e; "${c[@]}" --json "$json" >"$log" 2>&1; rc=$?; set -e
  el=$(( $(date +%s)-t0 ))
  $TIMING_PY record --phase "$PHASE" --key "$tkey" --name "$name" --secs "$el" --rc "$rc" --commit "$C" --url "$URL" 2>/dev/null || true
  grep -h '^upstream (' "$log" 2>/dev/null | tail -1 | sed "s/^/  $name: /" || true
  if [ $rc -eq 0 ]; then echo "$name: OK (${el}s)"; step_note "OK    $name (${el}s)"; return 0; fi
  echo "$name: failed on $URL ($(( $(date +%s)-t0 ))s) — checking against production"
  local bases=() nb bjson="$BASELINE_DIR/${STAMP}_$(basename "$json")" blog
  nb=$($BLP nightly-pick "$gkey" --max-age-h 12 ${BASE_ID:+--deployment "$BASE_ID"} || true)
  if [ -n "$nb" ] && $BLP compare "$json" "$nb" >/dev/null 2>&1; then
    bases=("$nb"); echo "  baseline: nightly $nb (all failures already there)"
  elif [ -n "$BASE_URL" ]; then
    blog="${bjson%.json}.log"; local b=()
    for a in "${cmd[@]}"; do b+=("${a//@URL@/$BASE_URL}"); done
    echo "  baseline: same guard on production $BASE_URL"
    rm -f "$bjson"; set +e; "${b[@]}" --json "$bjson" >"$blog" 2>&1; set -e
    [ -f "$bjson" ] && bases=("$bjson")
    [ -n "$nb" ] && bases+=("$nb")
  fi
  local rep="${log%.log}.baseline.txt"
  set +e; $BLP compare "$json" ${bases[@]+"${bases[@]}"} --report "$rep"; rc=$?; set -e
  if [ $rc -eq 0 ]; then
    echo "$name: KNOWN failures only (already on production) — not blocking"; step_note "KNOWN $name: $(grep -c '^KNOWN' "$rep") known failure(s), see $rep"; return 0
  fi
  step_note "FAIL  $name: new/blocking failure, see $rep"
  case "$PHASE" in preview|preview_smoke) fail_preview "$name" "$log";; *) fail_prod "$name" "$log";; esac
}

# Serial only (lock) — fastest first, stop on the first NEW failure.
_GS_SHORT=$(git -C "$REPO" rev-parse --short=7 "$C" 2>/dev/null || echo "${C:0:7}")
guard_lock_acquire "guards_scoped $PHASE $_GS_SHORT" "$_GS_SHORT" || exit $?   # 12-05-26 (t3648u): a run already holding the lock on this same commit refuses at once (rc 76) instead of queueing a repeat
if [ "$NEED_PROD_LIVE_SMOKE" = 1 ]; then
  # 12-29 trim: production live smoke replaces the post-live label / dropdown reruns (see the prod_smoke plan above)
  PLTOK=$(git -C "$REPO" show "$C:tools/fast/site/index.html" | grep -o 'viewer\.js?v=[^"]*' | head -1 | cut -d= -f2)
  PLQA="${GX_PLQA:-python3 /workspace/wx-models-site/qa_guards/prod_live_smoke.py}"
  run_step "production live smoke (new viewer token, map page + Studio paint a map with data, no errors)" prod_live_smoke "$GX_LOG/prod_live_smoke_${SUF}.log" $PLQA @URL@ --expect-token "${PLTOK:-missing}"
fi
if [ "$NEED_DEFAULT_ZOOMABLE" = 1 ]; then
  # 01-02-2027 (Benjamin): permanent default-view guard on every deploy. Always blocks.
  # Previews: test the exact candidate commit on the production origin, so Access headers stay on the production host.
  DZ="$GX_LOG/default_zoomable_$SUF.log"
  if [ "$URL" = "https://wx-forecast-maps.pages.dev" ]; then
    run_step "default Zoomable (new tabs with stale storage, explicit views, reload: desktop and iPhone)" default_zoomable "$DZ" python3 /workspace/wx-models-site/qa_guards/default_zoomable_guard.py @URL@
  else
    run_step "default Zoomable (new tabs with stale storage, explicit views, reload: desktop and iPhone)" default_zoomable "$DZ" python3 /workspace/wx-models-site/qa_guards/default_zoomable_guard.py @URL@ --repo "$REPO" --commit "$C"
  fi
fi
if [ "$NEED_DROPDOWNS" = 1 ] && [ "$PHASE" != preview_smoke ] && git -C "$REPO" cat-file -e "$C:tools/fast/site/dropdowns.js" 2>/dev/null; then
  DDQA="${GX_DDQA:-python3 /workspace/wx-models-site/qa_guards/dropdown_guard.py}"
  run_step "dropdown menus (Product, Runs, View: stable, opaque, selectable)" dropdowns "$GX_LOG/dropdowns_${SUF}.log" $DDQA @URL@
fi
if [ "$NEED_PASS" = 1 ]; then
  # Always real floors when chart code touched — never skip.
  run_step "pass chart guard (full)" pass "$GX_LOG/pass_chart_${SUF}_scoped.log" $PQA @URL@
elif [ "$NEED_PASS_SMOKE" = 1 ]; then
  run_step "pass chart guard (smoke)" pass:pass_smoke "$GX_LOG/pass_chart_${SUF}_smoke.log" $PQA @URL@ --smoke
fi
if [ "$NEED_PASS_STYLE" = 1 ]; then
  PSQA="${GX_PSQA:-python3 /workspace/wx-models-site/qa_guards/pass_style_guard.py}"
  PSSHOT="$GX_LOG/pass_style_${SUF}_shots"; mkdir -p "$PSSHOT"
  run_step "pass summary style (HRRR / EPS)" pass_style "$GX_LOG/pass_style_${SUF}.log" $PSQA @URL@ "$PSSHOT"
fi
if [ "$NEED_LAYOUT" = 1 ]; then
  rest_lg=()
  for g in "${LAYOUT_GROUPS[@]}"; do [ "$g" = map ] || rest_lg+=("$g"); done
  if printf '%s\n' "${LAYOUT_GROUPS[@]}" | grep -qx map; then
    run_step "layout guard (map @1920)" layout:layout_map "$GX_LOG/layout_${SUF}_scoped_map.log" $LQA @URL@ --groups map --sizes "$LAYOUT_SIZES" --one-prod
  fi
  if [ ${#rest_lg[@]} -gt 0 ]; then
    run_step "layout guard ($(IFS=,; echo "${rest_lg[*]}"))" layout "$GX_LOG/layout_${SUF}_scoped.log" $LQA @URL@ --groups "$(IFS=,; echo "${rest_lg[*]}")" --sizes "$LAYOUT_SIZES" --one-prod
  fi
fi
if [ "$NEED_STUDIO_DRAG" = 1 ]; then
  DQA="${GX_DQA:-python3 /workspace/wx-models-site/qa_guards/studio_drag_guard.py}"
  run_step "studio drag independence" studio_drag "$GX_LOG/studio_drag_${SUF}.log" $DQA @URL@
fi
if [ "$NEED_STUDIO_ALIGN" = 1 ]; then
  SAQA="${GX_SAQA:-python3 /workspace/wx-models-site/qa_guards/studio_alignment_guard.py}"
  SASHOT="$GX_LOG/studio_align_${SUF}_shots"; mkdir -p "$SASHOT"
  run_step "studio alignment (frames stay on Map's spot)" studio_align "$GX_LOG/studio_align_${SUF}.log" $SAQA @URL@ "$SASHOT"
fi
if [ "$NEED_SAT_TILE" = 1 ]; then
  TILEQA="${GX_TILEQA:-python3 /workspace/wx-models-site/qa_guards/satellite_tiling_guard.py}"
  TILESHOT="$GX_LOG/sat_tile_${SUF}_shots"
  mkdir -p "$TILESHOT"
  run_step "satellite GeoColor tiling" satellite_tiling "$GX_LOG/sat_tile_${SUF}.log" $TILEQA @URL@ "$TILESHOT"
fi
if [ "$NEED_SAT_SYNC" = 1 ]; then
  # 11-17 (t3205u) one clock: every visible satellite layer (+ radar) must show the same frame time at every loop step.
  # All failures are always_block, so a production that has the desync never excuses it.
  SYNCQA="${GX_SYNCQA:-python3 /workspace/wx-models-site/qa_guards/satellite_sync_guard.py}"
  SYNCSHOT="$GX_LOG/sat_sync_${SUF}_shots"; mkdir -p "$SYNCSHOT"
  run_step "satellite loop sync (one frame time per step)" satellite_sync "$GX_LOG/sat_sync_${SUF}.log" $SYNCQA @URL@ "$SYNCSHOT"
fi
if [ "$NEED_SAT_LINES" = 1 ]; then
  # 11-23 (t3327u) every satellite view (obs regions + Studio Same-as-map, own camera + zoomed out) has its line overlay.
  LINESQA="${GX_LINESQA:-python3 /workspace/wx-models-site/qa_guards/satellite_lines_guard.py}"
  LINESSHOT="$GX_LOG/sat_lines_${SUF}_shots"; mkdir -p "$LINESSHOT"
  run_step "satellite line overlay (every view)" satellite_lines "$GX_LOG/sat_lines_${SUF}.log" $LINESQA @URL@ "$LINESSHOT"
fi
if [ "$NEED_SAT_EDGE" = 1 ]; then
  # 12-04 (t3580u "weird blotchiness in the satellite around the edges on all satellite products") GeoColor / Clean IR / Water vapor must draw
  # GOES-East past ~106 W and keep every visible picture under 24 km per source pixel. Failures are always_block.
  EDGEQA="${GX_EDGEQA:-python3 /workspace/wx-models-site/qa_guards/satellite_edge_guard.py}"
  EDGESHOT="$GX_LOG/sat_edge_${SUF}_shots"; mkdir -p "$EDGESHOT"
  run_step "satellite edge (no stretched far-east / limb picture, every band)" satellite_edge "$GX_LOG/sat_edge_${SUF}.log" $EDGEQA @URL@ "$EDGESHOT"
fi
if [ "$NEED_TOWN_GEO" = 1 ]; then
  # 11-28 (Benjamin t3439u/t3440u "Make sure that NEVER happens"): every model's newest run, every labeled view, map page + Studio:
  # town slots vs real lat/lon, dots vs the data LUT, coast points vs basemap ink, names-only maps keep names on their dots. Always blocks.
  TGQA="${GX_TGQA:-python3 /workspace/wx-models-site/qa_guards/town_anchor_guard.py}"
  run_step "town labels vs geography (every model + Studio)" town_anchor "$GX_LOG/town_geo_${SUF}.log" $TGQA @URL@ "${TOWN_GEO_MODELS:-}" "$GX_LOG/town_geo_${SUF}_detail.json"
  # 12-04 (Benjamin t3588u "why are the numbers on this map all JACKED up"): what Studio frames PAINT: each number on its own name's line
  # right after it, no overlaps / edge cuts / run-time label repairs, Washington (wide) labels in the same spots on every product. Always blocks.
  LPQA="${GX_LPQA:-python3 /workspace/wx-models-site/qa_guards/label_pair_guard.py}"
  run_step "label units on painted Studio frames (number beside its own name)" label_pair "$GX_LOG/label_pair_${SUF}.log" $LPQA @URL@
fi
if [ "$NEED_ZOOM_TOWNS" = 1 ] && [ "$PHASE" != preview_smoke ]; then
  # 12-18 (Benjamin t4205u "glitch in how many towns are showing up in zoomable at this range" + "We need this to not break, ever"):
  # Zoomable town / mountain pass labels on every deploy: no label overlaps, no crowded whole-state / PNW view, population priority,
  # named passes at the whole-state view, and scrubbing still steps frames quickly. Always blocks.
  ZTQA="${GX_ZTQA:-python3 /workspace/wx-models-site/qa_guards/zoom_town_labels_guard.py}"
  if [ "$ZOOM_SHORT" = 1 ]; then
    # 12-29 trim: no label / Zoomable code changed -> short mode (representative cases, same assertions, brief scrub)
    run_step "Zoomable town / pass labels SHORT (no overlaps, spacing, population priority, passes, brief scrub)" zoom_town_labels:zoom_town_labels_short "$GX_LOG/zoom_towns_${SUF}.log" $ZTQA @URL@ --short
  else
    run_step "Zoomable town / pass labels (no overlaps, spacing, population priority, passes, scrub)" zoom_town_labels "$GX_LOG/zoom_towns_${SUF}.log" $ZTQA @URL@
  fi
  # 01-01-2027 (Benjamin 3:08 PM PT): Zoomable pan & pinch-zoom overlay alignment (no #rmap lag, 0px lock, no label flicker on desktop + phone). Always blocks.
  ZPAQA="${GX_ZPAQA:-python3 /workspace/wx-models-site/qa_guards/zoom_pan_align_guard.py}"
  run_step "Zoomable pan & pinch overlay alignment (desktop + phone, 0 flicker)" zoom_pan_align "$GX_LOG/zoom_pan_align_${SUF}.log" $ZPAQA @URL@
fi
if [ "$NEED_SOCIAL_PHONE" = 1 ] && [ "$PHASE" != preview_smoke ]; then
  # 01-01-2027 (Benjamin 3:13-3:19 PM PT): Social loop maker phone layout. Always blocks when Social or Studio files change.
  SPQA="${GX_SPQA:-python3 /workspace/wx-models-site/qa_guards/social_phone_guard.py}"
  run_step "Social phone loop maker (overflow, 44 px targets, Make loop, one model picker, fresh run)" social_phone "$GX_LOG/social_phone_${SUF}.log" $SPQA @URL@
fi
if [ "$NEED_SCRUB_SMOOTH" = 1 ] && [ "$PHASE" != preview_smoke ]; then
  # 12-26 (Benjamin 9:58-10:01 AM PT): smooth arrow-key hold and click-and-drag hour-scrubber guard across smooth + heavy precip-type products on every deploy. Always blocks.
  SSQA="${GX_SSQA:-python3 /workspace/wx-models-site/qa_guards/scrub_smooth_guard.py}"
  run_step "smooth scrubbing (arrow-key hold + slider drag: HRRR ptype and w500, RRFS ptype, IFS t2m, Zoomable, Phone)" scrub_smooth "$GX_LOG/scrub_smooth_${SUF}.log" $SSQA @URL@
fi
if [ "$NEED_READOUT_CREDIT" = 1 ]; then
  # 11-28 (t3444u): peak-gust data readout must never overlap license credits on Studio frames or the map page.
  RCQA="${GX_RCQA:-python3 /workspace/wx-models-site/qa_guards/readout_credits_guard.py}"
  RCSHOT="$GX_LOG/readout_credits_${SUF}_shots"; mkdir -p "$RCSHOT"
  run_step "readout vs credits (Studio + map page)" readout_credits "$GX_LOG/readout_credits_${SUF}.log" $RCQA @URL@ "$RCSHOT"
fi
if [ "$NEED_LABEL_SHARP" = 1 ]; then
  LSQA="${GX_LSQA:-python3 /workspace/wx-models-site/qa_guards/label_sharpness_guard.py}"
  LSSHOT="$GX_LOG/label_sharp_${SUF}_shots"
  mkdir -p "$LSSHOT"
  run_step "label sharpness + coast font + wawide extent" label_sharpness "$GX_LOG/label_sharp_${SUF}.log" $LSQA @URL@ "$LSSHOT"
fi
if [ "$NEED_TIDE" = 1 ]; then
  TQA="${GX_TQA:-python3 /workspace/wx-models-site/qa_guards/tide_viewer_guard.py}"
  TSHOT="$GX_LOG/tide_${SUF}_shots"; mkdir -p "$TSHOT"
  run_step "tides viewer (page + Studio Tides)" tide_viewer "$GX_LOG/tide_${SUF}.log" $TQA @URL@ "$TSHOT"
  # Wind-identity unit test (on − off = STOFS wind_comp). Never skip the viewer guard to run this.
  WIND_PY=""
  if [ -f "$REPO/qa_guards/test_tide_wind_ib.py" ]; then
    WIND_PY="$REPO/qa_guards/test_tide_wind_ib.py"
  elif [ -f /workspace/wx-models-site/qa_guards/test_tide_wind_ib.py ]; then
    WIND_PY=/workspace/wx-models-site/qa_guards/test_tide_wind_ib.py
  fi
  if [ -n "$WIND_PY" ]; then
    run_step "tide wind identity" tide_wind_id "$GX_LOG/tide_wind_${SUF}.log" python3 "$WIND_PY"
  fi
  # All-station flood-line walk, with sanctioned Access headers inside qa_floodlines.py.
  FLOOD_PY=""
  if [ -f "$REPO/qa_floodlines.py" ]; then
    FLOOD_PY="$REPO/qa_floodlines.py"
  elif [ -f /workspace/wx-models-site/qa_guards/qa_floodlines.py ]; then
    FLOOD_PY=/workspace/wx-models-site/qa_guards/qa_floodlines.py
  fi
  if [ -n "$FLOOD_PY" ]; then
    run_step "tide flood lines (all stations)" tide_floodlines "$GX_LOG/tide_flood_${SUF}.log" python3 "$FLOOD_PY" @URL@
  fi
fi
if [ "$NEED_TIDE_SMOKE" = 1 ]; then
  # 11-21 plan F: ~20 s tides smoke on ships that do not touch tide code (full tides guard: tide changes + nightly)
  TQA="${GX_TQA:-python3 /workspace/wx-models-site/qa_guards/tide_viewer_guard.py}"
  run_step "tides smoke (page + Studio Tides frame)" tide_smoke "$GX_LOG/tide_smoke_${SUF}.log" $TQA @URL@ --smoke
fi
if [ "$NEED_TIDE_FRESH" = 1 ]; then
  TFQA="${GX_TFQA:-python3 /workspace/wx-models-site/qa_guards/tide_freshness_guard.py}"
  run_step "tide-file freshness" tide_freshness "$GX_LOG/tide_fresh_${SUF}.log" $TFQA
fi
if [ "$NEED_REFRESH" = 1 ]; then
  run_step "refresh guard (scoped)" refresh "$GX_LOG/guard_${SUF}_scoped.log" $RQA @URL@ --groups "$rg_csv" --sizes "$REFRESH_SIZES"
fi

echo "guards_scoped: all requested guards OK ($PHASE)"
# 11-21 plan A: a passing FULL preview run (not preview_smoke) is recorded so a ship of the very same build can reuse it (12 h).
if [ "$PHASE" = preview ]; then
  python3 /workspace/wx-models-site/qa_guards/verify_record.py write --commit "$(git -C "$REPO" rev-parse "$C")" --prod-c "$(git -C "$REPO" rev-parse "$PROD_C")" \
    --base-id "${BASE_ID:-}" --hash-stamp "/workspace/wx-models-site/ship_status/fast_deploy_hash_$(git -C "$REPO" rev-parse "$C" | cut -c1-7).json" \
    --plan "$PLAN_FILE" --steps "$STATUS_LINES" --pv "$URL" || true
fi
