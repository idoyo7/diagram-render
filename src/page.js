// 렌더용 HTML 을 만든다. 엔진 CSS/JS 는 인라인으로 넣어 페이지가 외부 요청을 전혀 하지 않게 한다.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ENGINE = process.env.ENGINE_DIR || join(dirname(fileURLToPath(import.meta.url)), '..', 'engine');
const rd = (p) => readFileSync(join(ENGINE, p), 'utf8');

export const ENGINE_REF = rd('REF').trim();
const ASSET = {
  base: rd('assets/css/custom.css'),
  flow: { css: rd('static/flow/flow.css'), js: rd('static/flow/flow.js') },
  seq: { css: rd('static/flow/seq.css'), js: rd('static/flow/seq.js') },
  lane: { css: rd('static/flow/lane.css'), js: rd('static/flow/lane.js') },
  bscore: { css: rd('static/flow/bscore.css'), js: rd('static/flow/bscore.js') },
  cfstl: { css: rd('static/flow/cfstl.css'), js: rd('static/flow/cfstl.js') },
  mnode: { css: rd('static/flow/mnode.css'), js: rd('static/flow/mnode.js') },
  rrev: { css: rd('static/flow/rrev.css'), js: rd('static/flow/rrev.js') },
  rstep: { css: rd('static/flow/rstep.css'), js: rd('static/flow/rstep.js') },
};
// 애니메이션 5종: 숏코드가 내는 figure 와 캡션 클래스. 엔진이 figure 첫 자식으로 <svg> 를 꽂는다.
const ANIM_HTML = {
  bscore: ['vm-bscore', 'bs-caption'],
  cfstl: ['vm-cfstl', 'cft-caption'],
  mnode: ['vm-mnode', 'mn-caption'],
  rrev: ['vm-rrev', 'rr-caption'],
  rstep: ['vm-rstep', 'rs-caption'],
};
const isAnimKind = (kind) => Object.hasOwn(ANIM_HTML, kind);

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// <script type=application/json> 안에 넣을 JSON. `</script`·`<!--` 가 닫힘/주석으로 읽히지 않게 `<` 를 이스케이프.
const jsonForScript = (o) => JSON.stringify(o).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
const cap = (cls, s) => (s.caption ? `<figcaption class="${cls}">${esc(s.caption)}</figcaption>` : '');

function body(kind, s) {
  if (isAnimKind(kind)) {
    // figcaption 은 비어 있어도 항상 낸다: 엔진이 비었으면 기본 설명을 채운다(cap() 을 쓰면 기본 캡션이 사라진다).
    // alt 는 그리지 않는다(블로그도 접힌 details 를 화면에서 숨긴다). variant 는 enum 검증을 거쳤지만 esc 도 건다.
    const [fig, capc] = ANIM_HTML[kind];
    const v = s.variant ? ` data-variant="${esc(s.variant)}"` : '';
    return `<figure class="${fig}"${v}><figcaption class="${capc}">${esc(s.caption ?? '')}</figcaption></figure>`;
  }
  switch (kind) {
    case 'flow':
      return `<figure class="vm-flow">${cap('flow-caption', s)}<script type="application/json" class="flow-spec">${jsonForScript(s)}</script></figure>`;
    case 'seq':
      return `<figure class="vm-seq">${cap('seq-caption', s)}<script type="application/json" class="seq-spec">${jsonForScript(s)}</script></figure>`;
    case 'lane':
      return `<figure class="vm-lane"><script type="application/json" class="lane-spec">${jsonForScript(s)}</script>${cap('lane-caption', s)}</figure>`;
    case 'kpis':
      return `<div class="vm-kpis">${s.items.map((i) => `<div class="vm-kpi${i.tone ? ` tone-${i.tone}` : ''}"><span class="vm-kpi-l">${esc(i.label)}</span><span class="vm-kpi-v">${esc(i.value)}</span>${i.sub ? `<span class="vm-kpi-s">${esc(i.sub)}</span>` : ''}</div>`).join('')}</div>`;
    case 'badge':
      return `<div class="rd-badges">${s.items.map((i) => `<span class="vm-badge${i.tone ? ` tone-${i.tone}` : ''}">${esc(i.text)}</span>`).join('')}</div>`;
    case 'bar':
      return `<div class="rd-bars">${s.rows.map((r) => {
        const a = Math.max(0, Math.min(100, +r.a)); const b = r.b === undefined ? null : Math.max(0, Math.min(100, +r.b));
        return `<div class="rd-bar-row"><span class="rd-bar-l">${esc(r.label)}</span><span class="vm-bar${b === null ? '' : ' split'}"><span class="a" style="width:${a}%"></span>${b === null ? '' : `<span class="b" style="width:${b}%"></span>`}</span><span class="rd-bar-v">${esc(r.text ?? (b === null ? `${a}%` : `${a}% / ${b}%`))}</span></div>`;
      }).join('')}</div>`;
  }
}

const FONT = `"Pretendard", "Noto Sans CJK KR", "Noto Sans KR", "Nanum Gothic", system-ui, -apple-system, "Segoe UI", sans-serif`;
const EXTRA = `
html, body { margin: 0; }
body { font-family: ${FONT}; font-size: 15px; line-height: 1.6; background: #fff; color: #1a1a1a; }
html.dark body { background: #111111; color: #f2f2ef; }
#root { padding: 4px; box-sizing: border-box; }
#root figure, #root > .vm-kpis { margin: 0; }
.rd-badges { display: flex; flex-wrap: wrap; gap: 8px; padding: 6px 0; }
.rd-bars { display: grid; gap: 10px; padding: 6px 2px; }
.rd-bar-row { display: grid; grid-template-columns: minmax(8rem, 30%) 1fr 7.5rem; gap: 14px; align-items: center; font-size: 14px; }
.rd-bar-row .vm-bar { width: 100%; height: 10px; }
.rd-bar-v { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 13px; color: var(--vm-muted); text-align: right; white-space: nowrap; }
`;
// 애니메이션 5종에만 싣는다. 공용 EXTRA 에 넣으면 기존 6종 SVG 바이트가 바뀌어(head style 을 통째로 싣는다)
// 같은 캐시 키·ETag 에 다른 내용이 나간다.
// 캡션: 블로그에서는 hextra 의 `.content :where(figure):not(...) figcaption` 이 엔진의 단일 클래스 규칙을 이겨
// 14px/20px 가운데 정렬, gray-500(다크 gray-400)으로 보인다. 그 모양을 흉내 낸다(값은 hextra 토큰을 hex 로).
// transition/animation 끄기는 스크린샷이 전환 중간에 찍힐 여지를 없애는 보험이다.
export const ANIM_EXTRA = `
#root figure * { transition: none !important; animation: none !important; }
#root > figure > figcaption { margin-top: 8px; text-align: center; font-size: 14px; line-height: 20px; color: #6a7282; overflow-wrap: anywhere; }
html.dark #root > figure > figcaption { color: #99a1af; }
`;

export function buildHtml({ kind, spec, width, theme }) {
  const a = ASSET[kind];
  return `<!doctype html><html lang="ko"${theme === 'dark' ? ' class="dark"' : ''}><head><meta charset="utf-8">
<style>${ASSET.base}</style>${a ? `<style>${a.css}</style>` : ''}<style>${EXTRA}</style>${isAnimKind(kind) ? `<style>${ANIM_EXTRA}</style>` : ''}</head>
<body><div id="root" style="width:${width}px">${body(kind, spec)}</div>${a ? `<script>${a.js}</script>` : ''}</body></html>`;
}
