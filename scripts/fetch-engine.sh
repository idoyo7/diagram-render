#!/usr/bin/env bash
# study-hugo 의 도식 엔진 자산을 커밋 고정으로 engine/ 에 가져온다.
# 사용: bash scripts/fetch-engine.sh            (기본: 로컬 study-hugo 에서 git archive)
#       ENGINE_REPO=<git url|경로> ENGINE_REF=<sha> bash scripts/fetch-engine.sh
# 배포물은 pack.sh 번들(engine/ 포함)이고 컨테이너에서는 받지 않는다(운영 egress 차단). 받는 건 번들을 만드는 쪽이다.
#       bash scripts/fetch-engine.sh --check   engine/ 이 지금 REF·FILES 와 맞고 내용이 받을 때(SHA256SUMS)와 같으면 0, 아니면 1(받지 않는다)
set -euo pipefail
ENGINE_REF="${ENGINE_REF:-abb5c33b8c4480eda4638fd4f68a1d30cbea73cb}"
ENGINE_REPO="${ENGINE_REPO:-$HOME/evejuni/study-hugo}"
OUT="$(cd "$(dirname "$0")/.." && pwd)/engine"
FILES=(static/flow/flow.js static/flow/flow.css static/flow/seq.js static/flow/seq.css
       static/flow/lane.js static/flow/lane.css assets/css/custom.css
       static/flow/bscore.js static/flow/bscore.css static/flow/cfstl.js static/flow/cfstl.css
       static/flow/mnode.js static/flow/mnode.css static/flow/rrev.js static/flow/rrev.css
       static/flow/rstep.js static/flow/rstep.css)

if [ "${1:-}" = "--check" ]; then
  # FILES 가 늘었는데 옛 engine/ 이 남아 있으면 page.js 가 기동 때 ENOENT 로 죽는다. pack.sh 가 이걸로 판단한다.
  [ "$(cat "$OUT/REF" 2>/dev/null)" = "$ENGINE_REF" ] || { echo "engine/REF 가 $ENGINE_REF 가 아니다" >&2; exit 1; }
  for f in "${FILES[@]}"; do [ -f "$OUT/$f" ] || { echo "engine/$f 가 없다" >&2; exit 1; }; done
  # 손댄 엔진이 같은 ENGINE_REF(같은 캐시 키·ETag)로 묶이지 않게 내용도 본다.
  [ "$(cd "$OUT" && sha256sum "${FILES[@]}")" = "$(cat "$OUT/SHA256SUMS" 2>/dev/null)" ] || { echo "engine/ 내용이 받을 때(SHA256SUMS)와 다르다" >&2; exit 1; }
  exit 0
fi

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
(cd "$OUT" && sha256sum "${FILES[@]}" > SHA256SUMS)
echo "engine @ $ENGINE_REF -> $OUT"
