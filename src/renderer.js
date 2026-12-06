// 헤드리스 chromium 렌더러. 브라우저 하나를 재사용하고 요청마다 새 페이지를 연다.
// 페이지는 네트워크를 전부 막는다(SSRF·외부 유출 차단) — HTML 은 우리가 만든 것만 setContent 로 넣는다.
import puppeteer from 'puppeteer-core';
import { buildHtml } from './page.js';
import { BadRequest } from './spec.js';

const CHROMIUM = process.env.CHROMIUM_PATH || '/usr/bin/chromium';
const TIMEOUT_MS = +process.env.RENDER_TIMEOUT_MS || 15000;
const MAX_CONCURRENCY = +process.env.RENDER_CONCURRENCY || 2;
const MAX_QUEUE = +process.env.RENDER_QUEUE || 16;
const MAX_HEIGHT = 6000;
const SVG_CSS_FIX = (css) => css.replace(/:root/g, '.rd-svgroot').replace(/html\.dark/g, '.rd-svgroot.dark');

let browserP = null;
async function getBrowser() {
  if (browserP) { const b = await browserP; if (b.connected) return b; browserP = null; }
  browserP = puppeteer.launch({
    executablePath: CHROMIUM,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--no-zygote', '--font-render-hinting=none',
           '--disable-extensions', '--disable-background-networking', '--mute-audio', '--hide-scrollbars'],
  });
  return browserP;
}

// 동시성 제한 + 대기열 상한. 넘치면 429.
let active = 0;
const waiters = [];
async function acquire() {
  if (active < MAX_CONCURRENCY) { active++; return; }
  if (waiters.length >= MAX_QUEUE) throw new BadRequest('렌더 대기열이 가득 찼다', 429);
  await new Promise((res) => waiters.push(res));
}
function release() { const next = waiters.shift(); if (next) next(); else active--; }

export const stats = () => ({ active, queued: waiters.length });

export async function render(n) {
  await acquire();
  let page;
  const t0 = Date.now();
  try {
    const browser = await getBrowser();
    page = await browser.newPage();
    await page.setJavaScriptEnabled(true);
    await page.setRequestInterception(true);
    page.on('request', (r) => { const u = r.url(); (u.startsWith('about:') || u.startsWith('data:') ? r.continue() : r.abort()); });
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]); // 정지 프레임
    await page.setViewport({ width: Math.max(n.width + 16, 1280), height: 800, deviceScaleFactor: n.format === 'png' ? 2 : 1 });
    const job = (async () => {
      await page.setContent(buildHtml(n), { waitUntil: 'load', timeout: TIMEOUT_MS });
      if (['flow', 'seq', 'lane'].includes(n.kind)) await page.waitForSelector('#root svg', { timeout: TIMEOUT_MS });
      await page.evaluate(() => document.fonts.ready);
      const root = await page.$('#root');
      const box = await root.boundingBox();
      if (!box || box.height < 4) throw new BadRequest('렌더 결과가 비었다(spec 을 엔진이 그리지 못함)', 422);
      if (box.height > MAX_HEIGHT) throw new BadRequest('렌더 결과가 너무 높다', 422);
      if (n.format === 'png') {
        const buf = await root.screenshot({ type: 'png', omitBackground: false });
        return { type: 'image/png', body: Buffer.from(buf) };
      }
      const svg = await page.evaluate((cssFixSrc) => {
        const fix = new Function('css', `return (${cssFixSrc})(css)`);
        const r = document.getElementById('root');
        const w = r.offsetWidth, h = r.offsetHeight;
        const dark = document.documentElement.classList.contains('dark');
        const css = [...document.querySelectorAll('head style')].map((s) => fix(s.textContent)).join('\n');
        const clone = r.cloneNode(true);
        clone.querySelectorAll('script').forEach((s) => s.remove());
        const wrap = document.createElement('div');
        wrap.className = `rd-svgroot${dark ? ' dark' : ''}`;
        wrap.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
        wrap.style.cssText = `width:${w}px;height:${h}px;margin:0;background:${dark ? '#111111' : '#ffffff'};` +
          `color:${dark ? '#f2f2ef' : '#1a1a1a'};font-family:${getComputedStyle(document.body).fontFamily};font-size:15px;line-height:1.6`;
        const st = document.createElement('style'); st.textContent = css.replace(/body\s*\{/g, '.rd-svgroot{');
        wrap.append(st, clone);
        const xml = new XMLSerializer().serializeToString(wrap);
        return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><foreignObject width="${w}" height="${h}">${xml}</foreignObject></svg>`;
      }, SVG_CSS_FIX.toString());
      return { type: 'image/svg+xml; charset=utf-8', body: Buffer.from(svg) };
    })();
    let timer;
    const to = new Promise((_, rej) => { timer = setTimeout(() => rej(new BadRequest('렌더 시간 초과', 504)), TIMEOUT_MS); });
    try { return { ...(await Promise.race([job, to])), ms: Date.now() - t0 }; }
    finally { clearTimeout(timer); job.catch(() => {}); }
  } finally {
    if (page) await page.close().catch(() => {});
    release();
  }
}

export async function shutdown() { if (browserP) { const b = await browserP.catch(() => null); await b?.close().catch(() => {}); } }
