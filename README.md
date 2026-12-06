# diagram-render

study-hugo 의 도식 엔진(flow·seq·lane, 애니메이션 도식 bscore·cfstl·mnode·rrev·rstep, kpis·badge·bar 스타일)을 헤드리스 chromium 으로 렌더해 PNG/SVG 로 돌려주는 서비스. Outline 위키처럼 JS 를 안 돌리는 곳에 `![](url)` 로 블로그와 같은 모양의 도식을 넣는 용도다.

## 구성
- `scripts/fetch-engine.sh` — study-hugo 의 엔진 JS/CSS 를 **커밋 고정**(`ENGINE_REF`)으로 `engine/` 에 받는다. 배포물은 `scripts/pack.sh` 번들이고 `engine/` 을 함께 싣는다. 컨테이너는 엔진을 받지 않는다(운영 egress 차단). 로컬 study-hugo 가 없을 때만 `ENGINE_REPO` 에 git URL 을 준다.
- `src/spec.js` 입력 검증·캐시 키, `src/page.js` 렌더 HTML, `src/renderer.js` chromium·동시성, `src/server.js` HTTP·LRU 캐시.
- `encode.py` — spec JSON → URL 용 `src` (raw deflate + base64url, 표준 라이브러리).

## API
- `POST /render` `{kind, spec, format:'png'|'svg', width:320..1600, theme:'light'|'dark'}`
- `GET /render/<kind>.<png|svg>?src=<encode.py 출력>&width=&theme=`
- `GET /healthz`
- kind: `flow` `seq` `lane`(블로그 shortcode 의 JSON 스펙 그대로), `kpis` `{items:[{label,value,sub?,tone?}]}`, `badge` `{items:[{text,tone?}]}`, `bar` `{rows:[{label,a,b?,text?}]}`.
- 애니메이션 도식 kind: 데이터는 엔진에 박혀 있어 spec 은 숏코드 인자를 JSON 으로 옮긴 것뿐이다. `{{< mnode variant="multi" alt="…" >}}` 는 `{"variant":"multi","alt":"…"}` 가 된다.

  | kind | spec | variant (기본값 먼저) |
  |---|---|---|
  | `bscore` | `{caption?, alt?}` | 없음 |
  | `cfstl` | `{variant?, caption?, alt?}` | `latency` `threads` `burst` |
  | `mnode` | `{variant?, caption?, alt?}` | `single` `multi` |
  | `rrev` | `{variant?, caption?, alt?}` | `handoff` |
  | `rstep` | `{variant?, caption?, alt?}` | `deploy` `promote` `rollback` `fixed` |

  그림은 블로그에서 모션 줄이기를 켠 독자가 보는 마지막 단계 정지 프레임이다. `caption` 을 빼거나 공백만 주면 엔진의 기본 설명이 들어간다. `alt` 는 받기만 하고 그리지 않는다(블로그도 화면에서 숨긴다). 600자 한도는 똑같이 걸리니 긴 `alt` 는 지워도 된다. 표에 없는 키나 variant 는 400 이다. 숏코드의 `variant=""` 는 블로그에서 기본값으로 처리되지만 여기서는 400 이니 키를 빼고 보낸다. `caption` 에 XML 에서 못 쓰는 제어문자가 있어도 400 이다. `mnode` 숏코드 주석의 `cost` 는 엔진에 없어서 받지 않는다.
- 임의 URL·HTML 은 받지 않는다. 렌더 페이지는 네트워크 전체 차단, 애니메이션은 `prefers-reduced-motion` 으로 정지 프레임.
- 한도: spec 64KB(압축 해제 후), URL src 16KB, 배열 200·문자열 600자·깊이 8, 렌더 15초, 동시 2, 대기 16(넘으면 429), 결과 높이 6000px, 캐시 64MB(LRU). 응답은 `immutable` 캐시 + CSP `default-src 'none'`.

## 실행·시험
```
npm ci && bash scripts/fetch-engine.sh
PORT=8080 npm start
python3 encode.py test/samples/kpis-vmagent.json --kind kpis --base http://localhost:8080 --md
npm test                                   # API·입력 거부·주입·동시성
BASE=http://localhost:8080 [OUT=.out/x] bash test/render-samples.sh   # 샘플 11종 png(light/dark)+svg, 200 아니면 실패
node test/compare.mjs <hugo --destination 경로> http://localhost:8080 .out/cmp   # 블로그 대비 픽셀 비교
bash scripts/pack.sh app.tgz               # 배포 번들. engine/ 이 REF·FILES·내용과 어긋나면 다시 받는다
```
엔진 커밋(`ENGINE_REF`)을 올리면 `compare.mjs` 를 다시 돌린다. 애니메이션 5종의 캡션 모양(`page.js` 의 `ANIM_EXTRA`)은 블로그 테마 규칙을 흉내 낸 값이라, 블로그 쪽 캡션 CSS 가 바뀌면 틀린 값이 된다.
환경변수: `CHROMIUM_PATH` `ENGINE_DIR` `RENDER_TIMEOUT_MS` `RENDER_CONCURRENCY` `RENDER_QUEUE` `CACHE_MB` `PORT`.
