#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
stage="${STAGE_ROOT:-$root/tmp/wrangler_run}"
out="$stage/site_landing_$(date +%Y%m%d_%H%M%S)"
mkdir -p "$out"
copy_site() {
  local src="$1" dst="$2"; shift 2
  mkdir -p "$dst"
  (cd "$src" && tar cf - --exclude=__pycache__ --exclude=serve.py --exclude=START_WINDOWS.bat --exclude=README_RUN.txt "$@" .) | (cd "$dst" && tar xf -)
}
build_ar() {
  mkdir -p "$2/assets" "$2/vendor" "$2/fonts"
  cp "$root/src/ar/index.html" "$root/src/ar/ar.js" "$root/src/viewer/guide.js" "$root/src/viewer/nav.js" "$2/"
  cp "$root/src/viewer/vendor/three.module.js" "$root/src/viewer/vendor/three.core.js" "$root/src/viewer/vendor/three.LICENSE" "$2/vendor/"
  cp "$root/src/viewer/fonts/dm-sans-latin.woff2" "$2/fonts/"
  cp "$1/assets/manifest.json" "$1/assets/pois.json" "$1"/assets/*_collision.json "$2/assets/"
  if [ -f "$1/assets/map.webp" ]; then cp "$1/assets/map.webp" "$2/assets/"; fi
}
copy_site "$root/web/landing" "$out"
copy_site "$root/scenes/earlier/room/site" "$out/room"
copy_site "$root/scenes/earlier/hallway-bedroom/site" "$out/hallway"
copy_site "$root/scenes/earlier/bedroom-early/site" "$out/bedroom"
copy_site "$root/scenes/earlier/hallway-bedroom-4k/site" "$out/hallway-4k"
build_ar "$root/scenes/earlier/hallway-bedroom-4k/site" "$out/ar/hallway-4k"
copy_site "$root/scenes/earlier/researchpark/site" "$out/researchpark"
copy_site "$root/scenes/earlier/researchpark-blackwell/site" "$out/researchpark-blackwell"
build_ar "$root/scenes/earlier/researchpark/site" "$out/ar/researchpark"
copy_site "$root/scenes/round3-venue" "$out/venue" --exclude='*.rad' --exclude=./ar --exclude=venue.json --exclude=README.md
if [ -d "$root/scenes/round3-venue/ar" ]; then copy_site "$root/scenes/round3-venue/ar" "$out/venue/ar"; fi
if [ -n "${STAGE_ONLY:-}" ]; then echo "$out"; exit 0; fi
cd "$stage"
npx wrangler pages deploy "$(basename "$out")" --project-name namma-space --branch main --commit-dirty=true
