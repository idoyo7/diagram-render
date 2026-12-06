// 블로그(hugo 빌드 결과)의 도식 element 와 렌더 서비스 결과를 같은 폭에서 비교한다.
// 사용: node test/compare.mjs <hugo public 경로> <서비스 base> <출력 디렉터리>
import http from 'node:http';
import { readFileSync, existsSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import puppeteer from 'puppeteer-core';

const [pub, base, out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const srv = http.createServer((q, r) => {
  let p = decodeURIComponent(q.url.split('?')[0]); let f = join(pub, p);
  if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
  if (!existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': MIME[extname(f)] || 'application/octet-stream' }); r.end(readFileSync(f));
}).listen(0);
const port = srv.address().port;

const CASES = [
  { name: 'flow-istio', page: '/study/istio-mesh/', sel: 'figure.vm-flow', kind: 'flow', spec: 'test/samples/flow-istio.json' },
  { name: 'seq-zfs', page: '/media-nas/03-zfs-truenas-architecture/', sel: 'figure.vm-seq', kind: 'seq', spec: 'test/samples/seq-zfs.json', match: '쓰기는 메모리의 dirty 버퍼' },
  { name: 'lane-truenas', page: '/media-nas/01-truenas-performance-range/', sel: 'figure.vm-lane', kind: 'lane', spec: 'test/samples/lane-truenas.json', match: '200GbE 한 포트를 넘는 대역' },
  { name: 'kpis-vmagent', page: '/monitoring/victoriametrics-operations/05-vmagent-az-split/', sel: '.vm-kpis', kind: 'kpis', spec: 'test/samples/kpis-vmagent.json' },
  // 애니메이션 5종: 블로그도 reduced-motion 정지 프레임을 그린다. 한 페이지에 둘 이상이면 data-variant 로 고른다.
  { name: 'bscore', page: '/karpenter/13-consolidation-models/', sel: 'figure.vm-bscore', kind: 'bscore', spec: 'test/samples/bscore.json' },
  { name: 'cfstl', page: '/k8s-features/02-cpu-throttling/', sel: 'figure.vm-cfstl[data-variant="threads"]', kind: 'cfstl', spec: 'test/samples/cfstl.json' },
  { name: 'mnode', page: '/karpenter/13-consolidation-models/', sel: 'figure.vm-mnode[data-variant="multi"]', kind: 'mnode', spec: 'test/samples/mnode.json' },
  { name: 'rrev', page: '/rollouts/01-canary-step-analysisrun/', sel: 'figure.vm-rrev', kind: 'rrev', spec: 'test/samples/rrev.json' },
  { name: 'rstep', page: '/rollouts/02-rollback-window-weight/', sel: 'figure.vm-rstep[data-variant="rollback"]', kind: 'rstep', spec: 'test/samples/rstep.json' },
];

const browser = await puppeteer.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', headless: true, args: ['--no-sandbox', '--disable-gpu'] });
const rows = [];
for (const c of CASES) {
  const pg = await browser.newPage();
  await pg.setRequestInterception(true);
  pg.on('request', (r) => (r.url().startsWith(`http://localhost:${port}`) || r.url().startsWith('data:') ? r.continue() : r.abort()));
  await pg.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await pg.setViewport({ width: 1280, height: 1400, deviceScaleFactor: 2 });
  await pg.goto(`http://localhost:${port}${c.page}`, { waitUntil: 'load' });
  await new Promise((r) => setTimeout(r, 800));
  const handles = await pg.$$(c.sel);
  let el = c.match ? undefined : handles[0]; console.log(c.name, handles.length);
  if (c.match) for (const h of handles) { if ((await h.evaluate((e) => e.textContent)).includes(c.match)) { el = h; break; } }
  if (!el) throw new Error(`${c.name}: 블로그 ${c.page} 에서 ${c.sel} 를 찾지 못했다`);
  // 블로그 쪽 figure 에서 "크게 보기" 버튼은 숨긴다(서비스 결과에는 없다)
  await pg.addStyleTag({ content: '.vm-expand-btn, [class*="expand"] button, .flow-expand { display:none !important }' });
  // 스크롤·레이아웃 영향을 없애려고 대상만 좌상단에 고정 배치한 뒤 찍는다(폭은 원래 렌더 폭 유지).
  const w0 = await el.evaluate((e) => e.getBoundingClientRect().width);
  await el.evaluate((e, w) => { e.style.cssText += `;position:fixed;left:0;top:0;width:${w}px;margin:0;z-index:99999;`; document.body.style.overflow = 'hidden'; }, w0);
  await new Promise((r) => setTimeout(r, 700));
  const box = await el.evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
  const blogPng = Buffer.from(await pg.screenshot({ type: 'png', clip: { x: 0, y: 0, width: box.width, height: box.height } }));
  writeFileSync(join(out, `${c.name}-blog.png`), blogPng);
  const width = Math.round(box.width) + 8; // 서비스 #root 는 padding 4px
  const spec = JSON.parse(readFileSync(c.spec, 'utf8'));
  const res = await fetch(`${base}/render`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: c.kind, spec, format: 'png', width }) });
  if (!res.ok) throw new Error(`${c.name}: 서비스 응답 ${res.status} ${await res.text()}`);
  const svcPng = Buffer.from(await res.arrayBuffer());
  writeFileSync(join(out, `${c.name}-svc.png`), svcPng);
  // 픽셀 비교: 서비스 이미지에서 4px(=8 device px) 패딩을 잘라 블로그 element 와 겹친다.
  const cmp = await browser.newPage();
  const r = await cmp.evaluate(async (a, b) => {
    const load = (s) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.src = 'data:image/png;base64,' + s; });
    const A = await load(a), B = await load(b);
    const w = A.width, h = A.height;
    const mk = (img, ox, oy) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(img, ox, oy); return { c, d: x.getImageData(0, 0, w, h).data }; };
    const pa = mk(A, 0, 0), pb = mk(B, -8, -8);
    let sum = 0, diffPx = 0;
    for (let i = 0; i < pa.d.length; i += 4) { const d = (Math.abs(pa.d[i] - pb.d[i]) + Math.abs(pa.d[i + 1] - pb.d[i + 1]) + Math.abs(pa.d[i + 2] - pb.d[i + 2])) / 3; sum += d; if (d > 24) diffPx++; }
    const out = document.createElement('canvas'); out.width = w * 2; out.height = h; const o = out.getContext('2d'); o.drawImage(pa.c, 0, 0); o.drawImage(pb.c, w, 0);
    return { w, h, meanAbs: sum / (pa.d.length / 4), diffPct: 100 * diffPx / (pa.d.length / 4), side: out.toDataURL('image/png').split(',')[1], hB: B.height, hA: A.height };
  }, blogPng.toString('base64'), svcPng.toString('base64'));
  writeFileSync(join(out, `${c.name}-side.png`), Buffer.from(r.side, 'base64'));
  rows.push({ name: c.name, blog: `${Math.round(box.width)}x${Math.round(box.height)}`, svcH: `${Math.round(r.hB / 2) - 8}`, meanAbs: +r.meanAbs.toFixed(3), diffPct: +r.diffPct.toFixed(2) });
  await cmp.close(); await pg.close();
}
console.table(rows);
await browser.close(); srv.close();
