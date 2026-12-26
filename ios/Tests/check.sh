#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
swiftc -parse AyatLink/*.swift
swiftc AyatLink/Tracking.swift AyatLink/LinkProtocol.swift Tests/main.swift -o "$work/test"
channels=$(sed -n '/static let channels:/,/^    \]/p' AyatLink/FaceCapture.swift | tail -n +2 | tr -d ',.]')
# shellcheck disable=SC2086
"$work/test" $channels > "$work/messages"
node --input-type=module - "$work/messages" <<'JS'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { frame } from '../link/protocol.mjs'
const [pair, live, lost, hello, paired, pong, usbLive, usbLost] = readFileSync(process.argv[2], 'utf8').trim().split('\n').map(JSON.parse)
assert.deepEqual(pair, {pair: '001234'})
assert.equal(Object.keys(live.blendShapes).length, 52)
assert.deepEqual(frame(live), {type: 'frame', ...live})
assert.deepEqual(frame(lost), {type: 'frame', ...lost})
assert.deepEqual(hello, {hello: 'AyatLink', version: 1})
assert.deepEqual(paired, {paired: true})
assert.deepEqual(pong, {pong: true})
assert.deepEqual(usbLive, live)
assert.deepEqual(usbLost, lost)
console.log('Swift USB protocol, routing, Wi-Fi pairing, frame timing, pose, 52 channels and face loss passed.')
JS
