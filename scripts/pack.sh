#!/usr/bin/env bash
# 배포용 번들(app.tgz)을 만든다: src + package.json + engine. node_modules 는 이미지에 든 것을 쓴다.
# 사용: bash scripts/pack.sh <출력경로>   (기본 ./app.tgz)
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="$(realpath -m "${1:-app.tgz}")"
# REF 만 보면 FILES 가 늘었을 때 옛 engine/ 을 그대로 묶는다. REF·FILES·내용(SHA256SUMS)을 대조해 어긋나면 다시 받는다.
bash scripts/fetch-engine.sh --check || bash scripts/fetch-engine.sh
# 재현 가능한 번들: 이름 정렬, mtime·owner 고정, gzip 헤더 시각 제거
tar --sort=name --mtime='2026-01-01 00:00:00' --owner=0 --group=0 --numeric-owner \
    -cf - src package.json engine | gzip -n -9 > "$OUT"
echo "packed -> $OUT ($(stat -c %s "$OUT") bytes)"
