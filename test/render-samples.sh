#!/usr/bin/env bash
# 샘플 6종(+다크)을 서버에 렌더시켜 .out/ 에 저장하고 응답 시간을 찍는다.  사용: BASE=http://localhost:8080 bash test/render-samples.sh
set -euo pipefail
cd "$(dirname "$0")/.."; BASE="${BASE:-http://localhost:8080}"; mkdir -p .out
run() { # name kind fmt theme width
  local f="test/samples/$1.json" out=".out/$1-$4.$3"
  python3 - "$f" "$2" "$3" "$4" "$5" > .out/req.json <<'PY'
import json,sys
f,kind,fmt,theme,w=sys.argv[1:]
print(json.dumps({"kind":kind,"spec":json.load(open(f,encoding="utf-8")),"format":fmt,"theme":theme,"width":int(w)}))
PY
  curl -s -o "$out" -D .out/h.txt -w "%{http_code} %{time_total}s " -H 'content-type: application/json' --data @.out/req.json "$BASE/render"
  echo "$1 $3 $4 $(grep -i '^x-cache' .out/h.txt | tr -d '\r') $(stat -c %s "$out")B"
}
for t in light dark; do
  run flow-istio flow png $t 900; run flow-obs flow png $t 900; run seq-zfs seq png $t 900
  run lane-truenas lane png $t 900; run kpis-vmagent kpis png $t 720; run badge badge png $t 360; run bar bar png $t 640
done
run flow-istio flow svg light 900; run kpis-vmagent kpis svg light 720
