#!/bin/bash
# Stamps a new build number into the watch app, the phone service and the settings page,
# then installs it through the Zepp bridge, or shows a QR code with --qr. The files go back to their committed state afterwards.
set -euo pipefail
cd "$(dirname "$0")/.."
ZEUS="${ZEUS:-$HOME/.local/share/irisdial-zeus/node_modules/.bin/zeus}"
COUNTER="${COUNTER:-$HOME/.local/share/irisdial-zeus/build-number}"

n=$(( $(cat "$COUNTER" 2>/dev/null || echo 9) + 1 ))
saved=$(mktemp -d)
cp app.json shared/build.js "$saved/"
restore() { if [ -e "$saved/screenShot.png" ]; then mv "$saved/screenShot.png" "$HOME/Desktop/"; fi; cp "$saved/app.json" app.json; cp "$saved/build.js" shared/build.js; rm -rf "$saved"; }
trap restore EXIT
trap 'exit 130' INT TERM

printf "export const BUILD = '%s'\n" "$n" > shared/build.js
sed -E "s/(\"version\": \{ \"code\": )[0-9]+/\1$n/" "$saved/app.json" > app.json
grep -q "\"code\": $n," app.json || { echo "Could not stamp app.json"; exit 1; }
echo "$n" > "$COUNTER"

echo "=== BUILD $n ==="
if [ "${1:-}" = --qr ]; then "$ZEUS" preview; else
  # zeus always writes the screenshot to this path
  shot="$HOME/Desktop/screenShot.png"
  if [ -e "$shot" ]; then mv "$shot" "$saved/"; fi
  code=0; expect tools/watch.exp "$ZEUS" "$n" || code=$?
  sleep 1
  if [ -e "$shot" ]; then mv "$shot" "dist/watch-$n.png"; echo "Screenshot: $PWD/dist/watch-$n.png"; fi
  if [ $code -ne 0 ]; then exit $code; fi
fi
echo
echo "=== The watch must show: Build $n · phone $n ==="
