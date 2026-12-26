#!/usr/bin/env bash
# Build an unpack-and-run Linux distribution from the installed Electron version.
set -euo pipefail
cd "$(dirname "$0")/.."
test "$(uname -s)" = Linux
test -x desktop/node_modules/electron/dist/electron || node desktop/node_modules/electron/install.js
test -f dist/index.html || { echo 'Run npm run build first.' >&2; exit 1; }
cmp public/engine/Ayatsuri2D-LICENSE.txt dist/engine/Ayatsuri2D-LICENSE.txt
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
root="$work/AyatRender"
cp -a desktop/node_modules/electron/dist "$root"
mv "$root/electron" "$root/AyatRender"
rm -f "$root/resources/default_app.asar"
app="$root/resources/app"
mkdir -p "$app"/{desktop,bridge,link,node_modules}
cp -r dist "$app/"
cp desktop/{main.mjs,preload.cjs,services.mjs,server.mjs,shortcuts.mjs} "$app/desktop/"
cp bridge/relay.mjs "$app/bridge/"
cp link/{relay,protocol,trackers}.mjs "$app/link/"
cp -r node_modules/ws "$app/node_modules/"
printf '%s\n' '{"name":"ayatrender","productName":"AyatRender","version":"0.1.0","type":"module","main":"desktop/main.mjs"}' > "$app/package.json"
cp README.md "$root"
cp -a --parents bridge/README.md link/README.md ios/README.md desktop/README.md engine/README.md engine/NOTICE puppet/README.md src/lab/README.md "$root"
ln -s resources/app/dist "$root/public"
mkdir -p release
out="release/AyatRender-linux-$(uname -m).tar.gz"
tar -C "$work" -czf "$out" AyatRender
printf 'Created %s\n' "$out"
