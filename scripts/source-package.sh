#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p release
python3 -m zipfile -c release/AyatLink-iOS.zip ios
tar --exclude=node_modules --exclude=target --exclude=test-results --exclude=dist --exclude=xcuserdata \
  --transform='s#^#AyatRender/#' -czf release/AyatRender-source.tar.gz \
  .gitignore .prettierrc README.md bridge desktop docs engine index.html ios link native package.json package-lock.json public puppet scripts src tests tsconfig.json vite.config.ts
