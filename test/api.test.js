// 서버 API 테스트: node --test test/   (chromium 과 engine/ 이 있어야 한다)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { normalize, cacheKey, ANIM } from '../src/spec.js';
import { buildHtml, ANIM_EXTRA } from '../src/page.js';

const PORT = 18991, BASE = `http://127.0.0.1:${PORT}`;
let proc;
const sample = (n) => JSON.parse(readFileSync(new URL(`./samples/${n}.json`, import.meta.url), 'utf8'));
const enc = (o) => deflateRawSync(Buffer.from(JSON.stringify(o))).toString('base64url');
const post = (body) => fetch(`${BASE}/render`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

before(async () => {
  proc = spawn('node', ['src/server.js'], { env: { ...process.env, PORT: String(PORT) }, stdio: 'inherit' });
  for (let i = 0; i < 50; i++) { try { if ((await fetch(`${BASE}/healthz`)).ok) return; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  throw new Error('server did not start');
});
after(() => proc.kill());

test('POST png: 매직 넘버, 캐시 MISS 후 HIT', async () => {
  const body = { kind: 'kpis', spec: sample('kpis-vmagent'), format: 'png', width: 900 };
  const a = await post(body); assert.equal(a.status, 200); assert.equal(a.headers.get('x-cache'), 'MISS');
  const buf = Buffer.from(await a.arrayBuffer()); assert.equal(buf.subarray(1, 4).toString(), 'PNG');
  const b = await post(body); assert.equal(b.headers.get('x-cache'), 'HIT');
  assert.match(a.headers.get('cache-control'), /immutable/);
});

test('GET /render/<kind>.png?src= 가 POST 와 같은 결과', async () => {
  const spec = sample('flow-istio');
  const g = await fetch(`${BASE}/render/flow.png?src=${enc(spec)}&width=900&theme=dark`);
  assert.equal(g.status, 200); assert.equal(g.headers.get('content-type'), 'image/png');
  const p = await post({ kind: 'flow', spec, format: 'png', width: 900, theme: 'dark' });
  assert.equal(p.headers.get('x-cache'), 'HIT'); // 키 정규화: 같은 입력이면 같은 캐시
});

test('svg 는 XML 이고 script 가 없다', async () => {
  const r = await post({ kind: 'bar', spec: sample('bar'), format: 'svg' });
  const t = await r.text(); assert.match(t, /^<svg /); assert.ok(!/<script/i.test(t));
  assert.match(r.headers.get('content-security-policy'), /default-src 'none'/);
});

test('입력 거부: kind·format·width·tone·크기·깊이', async () => {
  const ok = sample('badge');
  for (const [b, st] of [
    [{ kind: 'url', spec: ok }, 400], [{ kind: 'badge', spec: ok, format: 'gif' }, 400],
    [{ kind: 'badge', spec: ok, width: 99999 }, 400], [{ kind: 'badge', spec: { items: [{ text: 'x', tone: 'evil' }] } }, 400],
    [{ kind: 'flow', spec: { nodes: 'x' } }, 400], [{ kind: 'badge', spec: { items: [{ text: 'x'.repeat(601) }] } }, 400],
    [{ kind: 'badge', spec: { items: Array(201).fill({ text: 'x' }) } }, 400],
    [{ kind: 'flow', spec: 'http://169.254.169.254/' }, 400],
  ]) assert.equal((await post(b)).status, st, JSON.stringify(b).slice(0, 80));
  assert.equal((await fetch(`${BASE}/render`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'x'.repeat(200000) })).status, 413);
  assert.equal((await fetch(`${BASE}/render/flow.png?src=!!`)).status, 400);
  assert.ok([400, 431].includes((await fetch(`${BASE}/render/flow.png?src=${'A'.repeat(20000)}`)).status)); // Node 헤더 상한(16KB)이 먼저 431
  assert.equal((await fetch(`${BASE}/render/../etc/passwd`)).status, 404);
  assert.equal((await fetch(`${BASE}/render/http%3A%2F%2Fx.png?src=AA`)).status, 404);
});

test('팽창 폭탄(deflate)은 413', async () => {
  const bomb = deflateRawSync(Buffer.alloc(5 * 1024 * 1024, 0x20)).toString('base64url');
  assert.ok(bomb.length < 16 * 1024);
  assert.equal((await fetch(`${BASE}/render/flow.png?src=${bomb}`)).status, 413);
});

test('스크립트 주입 문자열이 DOM 에 실행되지 않고 외부 요청도 안 나간다', async () => {
  const evil = '</script><img src=http://127.0.0.1:1/x onerror=document.title=1><script>fetch("http://127.0.0.1:1/")</script>';
  const r = await post({ kind: 'kpis', spec: { items: [{ label: evil, value: evil }] }, format: 'svg' });
  assert.equal(r.status, 200); const t = await r.text(); assert.ok(!/<img|<script/i.test(t.replace(/&lt;/g, '')));
  const f = await post({ kind: 'flow', spec: { caption: evil, nodes: [{ id: 'a', col: 0, row: 0, label: evil }], edges: [] }, format: 'svg' });
  assert.equal(f.status, 200); assert.ok(!/<img|<script/i.test((await f.text()).replace(/&lt;/g, '')));
  const b = await post({ kind: 'bscore', spec: { caption: `</figcaption>${evil}`, alt: evil }, format: 'svg' });
  assert.equal(b.status, 200); assert.ok(!/<img|<script/i.test((await b.text()).replace(/&lt;/g, '')));
});

test('동시 요청: 대기열 상한 안에서는 전부 200, 넘치면 429 이고 서버는 산다', async () => {
  const mk = (i) => post({ kind: 'kpis', spec: { items: [{ label: `n${i}`, value: String(i) }] }, format: 'png' });
  const rs = await Promise.all(Array.from({ length: 12 }, (_, i) => mk(i)));
  assert.ok(rs.every((r) => r.status === 200));
  const many = await Promise.all(Array.from({ length: 60 }, (_, i) => mk(1000 + i)));
  const codes = new Set(many.map((r) => r.status)); assert.ok([...codes].every((c) => c === 200 || c === 429), [...codes].join());
  assert.equal((await fetch(`${BASE}/healthz`)).status, 200);
});

// ── 애니메이션 도식 5종(bscore·cfstl·mnode·rrev·rstep): 숏코드 인자만 받아 reduced-motion 정지 프레임을 그린다
const ANIM_KINDS = Object.keys(ANIM);

test('애니메이션 5종: 샘플 png 200·매직 넘버, svg 에는 엔진 svg 와 캡션이 있고 script 가 없다', async () => {
  assert.deepEqual(ANIM_KINDS, ['bscore', 'cfstl', 'mnode', 'rrev', 'rstep']);
  for (const kind of ANIM_KINDS) {
    const p = await post({ kind, spec: sample(kind), format: 'png', width: 900 });
    assert.equal(p.status, 200, kind); assert.equal(p.headers.get('content-type'), 'image/png');
    assert.equal(Buffer.from(await p.arrayBuffer()).subarray(1, 4).toString(), 'PNG', kind);
    // alt 는 그리지 않는다. 샘플 alt 는 엔진 기본 캡션과 같은 문장일 수 있어(bscore) 표지 문자열로 본다.
    const s = await post({ kind, spec: { ...sample(kind), alt: 'ALT-SENTINEL-7f3' }, format: 'svg', width: 900, theme: 'dark' });
    assert.equal(s.status, 200, kind); const t = await s.text();
    assert.match(t, /^<svg /); assert.ok(!/<script/i.test(t), kind);
    assert.ok(t.includes(`class="vm-${kind}"`), kind);
    // 엔진이 꽂은 도식 svg(바깥 svg 말고 하나 더)
    assert.ok((t.match(/<svg[\s>]/g) || []).length >= 2, `${kind}: 엔진 svg 없음`);
    // 캡션이 비어 있지 않다: 샘플에 caption 이 없으면 엔진 기본 설명이 들어가야 한다(figcaption 을 항상 내는 이유)
    const cap = /<figcaption class="[a-z-]+caption">([^<]*)<\/figcaption>/.exec(t);
    assert.ok(cap && cap[1].trim().length > 0, `${kind}: 캡션이 비었다`);
    assert.ok(!t.includes('ALT-SENTINEL'), `${kind}: alt 가 그려졌다`);
  }
});

test('애니메이션 5종: GET src 와 POST 가 같은 키, variant 별로 그림이 다르다', async () => {
  const spec = sample('cfstl');
  const g = await fetch(`${BASE}/render/cfstl.png?src=${enc(spec)}&width=700&theme=dark`);
  assert.equal(g.status, 200); assert.equal(g.headers.get('content-type'), 'image/png');
  assert.equal((await post({ kind: 'cfstl', spec, format: 'png', width: 700, theme: 'dark' })).headers.get('x-cache'), 'HIT');
  const a = await post({ kind: 'mnode', spec: { variant: 'single' }, format: 'png', width: 700 });
  const b = await post({ kind: 'mnode', spec: { variant: 'multi' }, format: 'png', width: 700 });
  assert.equal(a.status, 200); assert.equal(b.status, 200);
  assert.notEqual(a.headers.get('etag'), b.headers.get('etag'));
  assert.ok(!Buffer.from(await a.arrayBuffer()).equals(Buffer.from(await b.arrayBuffer())));
});

test('애니메이션 5종 입력 거부: 모르는 키·범위 밖 variant·bscore variant·문자열 아닌 caption/alt·배열·긴 alt', async () => {
  for (const [kind, spec] of [
    ['cfstl', { varient: 'burst' }], ['cfstl', { variant: 'nope' }], ['mnode', { variant: 'cost' }],
    ['rstep', { variant: 'Rollback' }], ['rrev', { variant: 'canary' }], ['bscore', { variant: 'x' }],
    ['rrev', { caption: 1 }], ['rstep', { alt: ['x'] }], ['cfstl', { variant: null }], ['cfstl', { variant: ['threads'] }],
    ['rrev', []], ['bscore', 'x'], ['mnode', { variant: '"><script>alert(1)</script>' }],
    ['rrev', { alt: 'x'.repeat(601) }], ['bscore', { caption: { toString: 'x' } }],
    ['rrev', { caption: 'a\u0001b' }], ['bscore', { caption: '\u0000' }], ['cfstl', { caption: 'a\u000Bb' }], ['rstep', { caption: 'a\uFFFEb' }],
  ]) {
    const r = await post({ kind, spec, format: 'png' });
    assert.equal(r.status, 400, `${kind} ${JSON.stringify(spec).slice(0, 60)}`);
    const e = (await r.json()).error;
    assert.ok(!e.includes('varient') && !e.includes('<script'), `오류 메시지에 사용자 입력이 섞였다: ${e}`);
  }
  // GET 경로도 같은 검증을 탄다
  assert.equal((await fetch(`${BASE}/render/mnode.png?src=${enc({ variant: 'cost' })}`)).status, 400);
  assert.equal((await fetch(`${BASE}/render/bscore.svg?src=${enc({ caption: 'x', extra: 1 })}`)).status, 400);
});

test('애니메이션 5종 정규화: 기본 variant·alt·공백 caption 은 같은 캐시 키', async () => {
  const a = await post({ kind: 'rstep', spec: {}, format: 'png', width: 640 });
  assert.equal(a.status, 200); assert.equal(a.headers.get('x-cache'), 'MISS');
  const b = await post({ kind: 'rstep', spec: { variant: 'deploy', alt: 'x', caption: '  ' }, format: 'png', width: 640 });
  assert.equal(b.headers.get('x-cache'), 'HIT'); assert.equal(a.headers.get('etag'), b.headers.get('etag'));
  // 캡션을 주면 다른 그림이다
  const c = await post({ kind: 'rstep', spec: { caption: '고정 캡션' }, format: 'png', width: 640 });
  assert.equal(c.headers.get('x-cache'), 'MISS');
  // 단위: 정규화 결과
  assert.deepEqual(normalize({ kind: 'bscore', spec: { alt: 'a', caption: ' ' } }).spec, {});
  assert.deepEqual(normalize({ kind: 'cfstl', spec: {} }).spec, { variant: 'latency' });
  assert.deepEqual(normalize({ kind: 'rrev', spec: '{"alt":"x"}' }).spec, { variant: 'handoff' });
  assert.deepEqual(normalize({ kind: 'mnode', spec: { variant: 'multi', caption: ' c ' } }).spec, { variant: 'multi', caption: ' c ' });
  // CRLF·단독 CR 과 LF 캡션은 같은 캐시 키
  const k = (caption) => cacheKey(normalize({ kind: 'rrev', spec: { caption } }), 'e');
  assert.equal(k('가\r\n나\r다'), k('가\n나\n다'));
});

test('기존 6종 HTML 은 애니메이션 전용 CSS 를 싣지 않는다(SVG 바이트 불변), 5종은 싣고 figcaption 을 항상 낸다', () => {
  const old = [['flow', 'flow-istio'], ['seq', 'seq-zfs'], ['lane', 'lane-truenas'], ['kpis', 'kpis-vmagent'], ['badge', 'badge'], ['bar', 'bar']];
  for (const [kind, n] of old) {
    for (const theme of ['light', 'dark']) {
      const h = buildHtml(normalize({ kind, spec: sample(n), theme }));
      assert.ok(!h.includes(ANIM_EXTRA), `${kind}: ANIM_EXTRA 가 들어갔다`);
      assert.ok(!/vm-(bscore|cfstl|mnode|rrev|rstep)/.test(h), kind);
    }
  }
  for (const kind of ANIM_KINDS) {
    const h = buildHtml(normalize({ kind, spec: {}, width: 900 }));
    assert.ok(h.includes(ANIM_EXTRA), kind);
    assert.match(h, new RegExp(`<figure class="vm-${kind}"${kind === 'bscore' ? '' : ' data-variant="[a-z]+"'}><figcaption class="[a-z]+-caption"></figcaption></figure>`));
  }
  const h = buildHtml(normalize({ kind: 'mnode', spec: { variant: 'multi', caption: '<b>&"\'', alt: 'ALT-TEXT' } }));
  assert.ok(h.includes('data-variant="multi"') && h.includes('&lt;b&gt;&amp;&quot;&#39;') && !h.includes('ALT-TEXT'));
});
