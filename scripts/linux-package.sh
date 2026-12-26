#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
test "$(uname -s)" = Linux
test -x desktop/node_modules/electron/dist/electron || node desktop/node_modules/electron/install.js
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
root="$work/AyatRender"
cp -a desktop/node_modules/electron/dist "$root"
mv "$root/electron" "$root/AyatRender"
bash scripts/stage-desktop.sh "$root" native/target/release/ayat-output
out="release/AyatRender-linux-$(uname -m).tar.gz"
tar -C "$work" -czf "$out" AyatRender
printf 'Created %s\n' "$out"
