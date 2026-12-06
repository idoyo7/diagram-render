// POST /render, GET /render/<kind>.<fmt>?src=..., GET /healthz
import http from 'node:http';
import { BadRequest, LIMITS, normalize, decodeSrc, cacheKey } from './spec.js';
import { render, stats, shutdown } from './renderer.js';
import { ENGINE_REF } from './page.js';

const PORT = +process.env.PORT || 8080;
const CACHE_MAX_BYTES = (+process.env.CACHE_MB || 64) * 1024 * 1024;
const SEC = {
  'x-content-type-options': 'nosniff',
  // 이미지를 직접 열어도 스크립트·외부 로드가 없도록(foreignObject SVG 포함)
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox",
  'cross-origin-resource-policy': 'cross-origin',
};

// 결과 캐시(LRU, 바이트 상한) + 같은 키 동시 요청 합치기
const cache = new Map(); let cacheBytes = 0; const inflight = new Map();
const hits = { hit: 0, miss: 0 };
function cacheGet(k) { const v = cache.get(k); if (v) { cache.delete(k); cache.set(k, v); } return v; }
function cacheSet(k, v) {
  cache.set(k, v); cacheBytes += v.body.length;
  for (const [ek, ev] of cache) { if (cacheBytes <= CACHE_MAX_BYTES) break; cache.delete(ek); cacheBytes -= ev.body.length; }
}
async function renderCached(n) {
  const k = cacheKey(n, ENGINE_REF);
  const c = cacheGet(k);
  if (c) { hits.hit++; return { ...c, cache: 'HIT', key: k }; }
  let p = inflight.get(k);
  if (!p) {
    hits.miss++;
    p = render(n).then((r) => { cacheSet(k, r); return r; }).finally(() => inflight.delete(k));
    inflight.set(k, p);
  }
  const r = await p;
  return { ...r, cache: 'MISS', key: k };
}

function send(res, status, headers, body) {
  res.writeHead(status, { ...SEC, ...headers });
  res.end(body);
}
const json = (res, status, obj) => send(res, status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }, JSON.stringify(obj));

async function readBody(req, max, res) {
  if (+req.headers['content-length'] > max) { res.setHeader('connection', 'close'); throw new BadRequest('본문이 너무 크다', 413); }
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > max) { res.setHeader('connection', 'close'); throw new BadRequest('본문이 너무 크다', 413); } chunks.push(c); }
  return Buffer.concat(chunks).toString('utf8');
}

function reply(res, r, head) {
  send(res, 200, {
    'content-type': r.type,
    'content-length': r.body.length,
    // 같은 URL = 같은 입력 = 같은 결과(엔진 커밋이 키에 들어 있다). 위키가 오래 캐시해도 안전.
    'cache-control': 'public, max-age=86400, immutable',
    etag: `"${r.key.slice(0, 32)}"`,
    'x-cache': r.cache,
    'x-render-ms': String(r.ms ?? 0),
  }, head ? undefined : r.body);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/healthz') return json(res, 200, { ok: true, engine: ENGINE_REF, ...stats(), cacheEntries: cache.size, cacheBytes, ...hits });
    if (req.method === 'POST' && url.pathname === '/render') {
      if (!(req.headers['content-type'] || '').startsWith('application/json')) throw new BadRequest('content-type 은 application/json', 415);
      let body; try { body = JSON.parse(await readBody(req, LIMITS.specBytes + 1024, res)); } catch (e) { if (e instanceof BadRequest) throw e; throw new BadRequest('본문이 JSON 이 아니다'); }
      if (!body || typeof body !== 'object') throw new BadRequest('본문은 JSON 객체');
      const n = normalize({ kind: body.kind, spec: body.spec, format: body.format, width: body.width, theme: body.theme });
      return reply(res, await renderCached(n), false);
    }
    if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname.startsWith('/render/')) {
      const m = /^\/render\/([a-z]+)\.(png|svg)$/.exec(url.pathname);
      if (!m) throw new BadRequest('경로는 /render/<kind>.<png|svg>', 404);
      const n = normalize({
        kind: m[1], format: m[2], width: url.searchParams.get('width') ?? undefined,
        theme: url.searchParams.get('theme') ?? undefined, spec: decodeSrc(url.searchParams.get('src')),
      });
      return reply(res, await renderCached(n), req.method === 'HEAD');
    }
    throw new BadRequest('not found', 404);
  } catch (e) {
    if (e instanceof BadRequest) return json(res, e.status, { error: e.message });
    console.error('render error', e);
    return json(res, 500, { error: '내부 오류' });
  }
});
server.requestTimeout = 30000; server.headersTimeout = 10000;
server.listen(PORT, () => console.log(`diagram-render :${PORT} engine=${ENGINE_REF}`));
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { server.close(); shutdown().finally(() => process.exit(0)); });
