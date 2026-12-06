#!/usr/bin/env bash
# 샘플 11종(+다크)을 서버에 렌더시켜 $OUT(기본 .out/)에 저장하고 응답 시간을 찍는다. 200 이 아닌 응답이 있으면 끝에 실패로 끝난다.
# 사용: BASE=http://localhost:8080 [OUT=.out/more-kinds] bash test/render-samples.sh
set -euo pipefail
cd "$(dirname "$0")/.."; BASE="${BASE:-http://localhost:8080}"; OUT="${OUT:-.out}"; mkdir -p "$OUT"
fail=0
run() { # name kind fmt theme width
  local f="test/samples/$1.json" out="$OUT/$1-$4.$3" code secs
  python3 - "$f" "$2" "$3" "$4" "$5" > "$OUT/req.json" <<'PY'
import json,sys
f,kind,fmt,theme,w=sys.argv[1:]
print(json.dumps({"kind":kind,"spec":json.load(open(f,encoding="utf-8")),"format":fmt,"theme":theme,"width":int(w)}))
PY
  read -r code secs < <(curl -s -o "$out" -D "$OUT/h.txt" -w '%{http_code} %{time_total}\n' -H 'content-type: application/json' --data @"$OUT/req.json" "$BASE/render")
  [ "$code" = 200 ] || fail=$((fail + 1))
  echo "$code ${secs}s render=$(grep -i '^x-render-ms' "$OUT/h.txt" | tr -d '\r' | sed 's/.*: //')ms $1 $3 $4 $(grep -i '^x-cache' "$OUT/h.txt" | tr -d '\r') $(stat -c %s "$out")B"
}
for t in light dark; do
  run flow-istio flow png $t 900; run flow-obs flow png $t 900; run seq-zfs seq png $t 900
  run lane-truenas lane png $t 900; run kpis-vmagent kpis png $t 720; run badge badge png $t 360; run bar bar png $t 640
  # 애니메이션 5종(정지 프레임). 폭은 엔진 viewBox(840~940)에 맞춘다.
  run bscore bscore png $t 900; run cfstl cfstl png $t 900; run mnode mnode png $t 900
  run rrev rrev png $t 960; run rstep rstep png $t 960
done
run flow-istio flow svg light 900; run kpis-vmagent kpis svg light 720
run bscore bscore svg light 900; run cfstl cfstl svg dark 900; run mnode mnode svg light 900
run rrev rrev svg light 960; run rstep rstep svg light 960
rm -f "$OUT/req.json" "$OUT/h.txt"
[ "$fail" = 0 ] || { echo "실패 $fail 건" >&2; exit 1; }
