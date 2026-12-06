# diagram-render

study-hugo 의 도식 엔진(flow·seq·lane 와 kpis·badge·bar 스타일)을 헤드리스 chromium 으로 렌더해 PNG/SVG 로 돌려주는 서비스. Outline 위키처럼 JS 를 안 돌리는 곳에 `![](url)` 로 블로그와 같은 모양의 도식을 넣는 용도다.

## 구성
- `scripts/fetch-engine.sh` — study-hugo 의 엔진 JS/CSS 를 **커밋 고정**(`ENGINE_REF`)으로 `engine/` 에 받는다. 컨테이너에서는 `ENGINE_REPO` 를 git URL 로 준다.
- `src/spec.js` 입력 검증·캐시 키, `src/page.js` 렌더 HTML, `src/renderer.js` chromium·동시성, `src/server.js` HTTP·LRU 캐시.
- `encode.py` — spec JSON → URL 용 `src` (raw deflate + base64url, 표준 라이브러리).

## API
- `POST /render` `{kind, spec, format:'png'|'svg', width:320..1600, theme:'light'|'dark'}`
- `GET /render/<kind>.<png|svg>?src=<encode.py 출력>&width=&theme=`
- `GET /healthz`
- kind: `flow` `seq` `lane`(블로그 shortcode 의 JSON 스펙 그대로), `kpis` `{items:[{label,value,sub?,tone?}]}`, `badge` `{items:[{text,tone?}]}`, `bar` `{rows:[{label,a,b?,text?}]}`.
- 임의 URL·HTML 은 받지 않는다. 렌더 페이지는 네트워크 전체 차단, 애니메이션은 `prefers-reduced-motion` 으로 정지 프레임.
- 한도: spec 64KB(압축 해제 후), URL src 16KB, 배열 200·문자열 600자·깊이 8, 렌더 15초, 동시 2, 대기 16(넘으면 429), 결과 높이 6000px, 캐시 64MB(LRU). 응답은 `immutable` 캐시 + CSP `default-src 'none'`.

## 실행·시험
```
npm ci && bash scripts/fetch-engine.sh
PORT=8080 npm start
python3 encode.py test/samples/kpis-vmagent.json --kind kpis --base http://localhost:8080 --md
npm test                                   # API·입력 거부·주입·동시성
BASE=http://localhost:8080 bash test/render-samples.sh
node test/compare.mjs <hugo --destination 경로> http://localhost:8080 .out/cmp   # 블로그 대비 픽셀 비교
```
환경변수: `CHROMIUM_PATH` `ENGINE_DIR` `RENDER_TIMEOUT_MS` `RENDER_CONCURRENCY` `RENDER_QUEUE` `CACHE_MB` `PORT`.
