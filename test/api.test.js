// 서버 API 테스트: node --test test/   (chromium 과 engine/ 이 있어야 한다)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';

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
});

test('동시 요청: 대기열 상한 안에서는 전부 200, 넘치면 429 이고 서버는 산다', async () => {
  const mk = (i) => post({ kind: 'kpis', spec: { items: [{ label: `n${i}`, value: String(i) }] }, format: 'png' });
  const rs = await Promise.all(Array.from({ length: 12 }, (_, i) => mk(i)));
  assert.ok(rs.every((r) => r.status === 200));
  const many = await Promise.all(Array.from({ length: 60 }, (_, i) => mk(1000 + i)));
  const codes = new Set(many.map((r) => r.status)); assert.ok([...codes].every((c) => c === 200 || c === 429), [...codes].join());
  assert.equal((await fetch(`${BASE}/healthz`)).status, 200);
});
