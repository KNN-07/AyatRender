#!/usr/bin/env bash
# Cross-package x64 on Linux with the MinGW Rust target and linker installed.
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(node -p "require('./desktop/node_modules/electron/package.json').version")
artifact="electron-v$version-win32-x64.zip"
checksum=$(node -p "require('./desktop/node_modules/electron/checksums.json')['$artifact']")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
archive=${ELECTRON_WINDOWS_ZIP:-"$work/$artifact"}
if [[ ! -f "$archive" ]]; then
  curl -fLsS --retry 2 "https://github.com/electron/electron/releases/download/v$version/$artifact" -o "$archive"
fi
printf '%s  %s\n' "$checksum" "$archive" | sha256sum --check -
root="$work/AyatRender"
unzip -q "$archive" -d "$root"
mv "$root/electron.exe" "$root/AyatRender.exe"
cargo build --manifest-path native/Cargo.toml --target x86_64-pc-windows-gnu --release --locked
bash scripts/stage-desktop.sh "$root" native/target/x86_64-pc-windows-gnu/release/ayat-output.exe
python3 -m zipfile -c release/AyatRender-windows-x64.zip "$root"
printf 'Created release/AyatRender-windows-x64.zip\n'
