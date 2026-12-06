#!/usr/bin/env bash
# study-hugo 의 도식 엔진 자산을 커밋 고정으로 engine/ 에 가져온다.
# 사용: bash scripts/fetch-engine.sh            (기본: 로컬 study-hugo 에서 git archive)
#       ENGINE_REPO=<git url|경로> ENGINE_REF=<sha> bash scripts/fetch-engine.sh
# 컨테이너 initContainer 에서도 같은 스크립트를 쓴다(ENGINE_REPO 를 URL 로 준다).
set -euo pipefail
ENGINE_REF="${ENGINE_REF:-abb5c33b8c4480eda4638fd4f68a1d30cbea73cb}"
ENGINE_REPO="${ENGINE_REPO:-$HOME/evejuni/study-hugo}"
OUT="$(cd "$(dirname "$0")/.." && pwd)/engine"
FILES=(static/flow/flow.js static/flow/flow.css static/flow/seq.js static/flow/seq.css
       static/flow/lane.js static/flow/lane.css assets/css/custom.css)

rm -rf "$OUT"; mkdir -p "$OUT"
if [ -d "$ENGINE_REPO/.git" ]; then
  git -C "$ENGINE_REPO" archive "$ENGINE_REF" "${FILES[@]}" | tar -x -C "$OUT"
else
  tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
  git init -q "$tmp" && git -C "$tmp" remote add origin "$ENGINE_REPO"
  git -C "$tmp" fetch -q --depth 1 origin "$ENGINE_REF"
  git -C "$tmp" archive FETCH_HEAD "${FILES[@]}" | tar -x -C "$OUT"
fi
echo "$ENGINE_REF" > "$OUT/REF"
echo "engine @ $ENGINE_REF -> $OUT"
