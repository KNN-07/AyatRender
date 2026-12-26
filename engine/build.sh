#!/bin/sh
set -eu
cd "$(dirname "$0")"
cargo build --locked --target wasm32-unknown-unknown --release
mkdir -p ../public/engine
cp "${CARGO_TARGET_DIR:-target}/wasm32-unknown-unknown/release/ayatrender.wasm" ../public/engine/
chmod 644 ../public/engine/ayatrender.wasm
