// 입력 검증과 정규화. 받는 것은 kind + spec(JSON) 뿐이고 URL·HTML 은 받지 않는다.
import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';

export const KINDS = ['flow', 'seq', 'lane', 'kpis', 'badge', 'bar'];
export const FORMATS = ['png', 'svg'];
export const THEMES = ['light', 'dark'];
export const LIMITS = {
  specBytes: 64 * 1024,       // 압축 해제 후 JSON 상한
  encodedChars: 16 * 1024,    // GET src 상한(URL 길이)
  widthMin: 320, widthMax: 1600, widthDefault: 900,
  items: 200,                 // 노드·간선·레인·스텝·타일 등 배열 길이 상한
  str: 600,                   // 문자열 하나 상한
};
const TONES = new Set(['good', 'warn', 'bad', 'info']);

export class BadRequest extends Error {
  constructor(msg, status = 400) { super(msg); this.status = status; }
}

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

// 구조·크기만 본다(엔진이 모르는 키는 엔진이 무시). 문자열 길이·배열 길이·깊이 상한.
function walk(v, depth = 0) {
  if (depth > 8) throw new BadRequest('spec 중첩이 너무 깊다');
  if (typeof v === 'string') { if (v.length > LIMITS.str) throw new BadRequest('spec 문자열이 너무 길다'); }
  else if (Array.isArray(v)) {
    if (v.length > LIMITS.items) throw new BadRequest('spec 배열이 너무 길다');
    v.forEach((x) => walk(x, depth + 1));
  } else if (isObj(v)) {
    const keys = Object.keys(v);
    if (keys.length > 64) throw new BadRequest('spec 키가 너무 많다');
    if (keys.some((k) => k === '__proto__')) throw new BadRequest('금지된 키');
    keys.forEach((k) => walk(v[k], depth + 1));
  }
}

const need = (cond, msg) => { if (!cond) throw new BadRequest(msg); };

function checkShape(kind, s) {
  need(isObj(s), 'spec 은 JSON 객체여야 한다');
  switch (kind) {
    case 'flow':
      need(Array.isArray(s.nodes) && s.nodes.length > 0, 'flow: nodes 배열이 필요하다');
      break;
    case 'seq':
      need(Array.isArray(s.participants) && Array.isArray(s.steps), 'seq: participants, steps 가 필요하다');
      break;
    case 'lane':
      need(isObj(s.axis) && Array.isArray(s.lanes), 'lane: axis, lanes 가 필요하다');
      break;
    case 'kpis':
      need(Array.isArray(s.items) && s.items.length > 0, 'kpis: items 배열이 필요하다');
      s.items.forEach((i) => need(isObj(i) && typeof i.label === 'string' && typeof i.value === 'string', 'kpis: item 에 label, value(문자열)가 필요하다'));
      break;
    case 'badge':
      need(Array.isArray(s.items) && s.items.length > 0, 'badge: items 배열이 필요하다');
      s.items.forEach((i) => need(isObj(i) && typeof i.text === 'string', 'badge: item 에 text 가 필요하다'));
      break;
    case 'bar':
      need(Array.isArray(s.rows) && s.rows.length > 0, 'bar: rows 배열이 필요하다');
      s.rows.forEach((r) => need(isObj(r) && typeof r.label === 'string' && Number.isFinite(+r.a), 'bar: row 에 label, a(숫자)가 필요하다'));
      break;
  }
  if (kind === 'kpis' || kind === 'badge') {
    for (const i of s.items) if (i.tone !== undefined && !TONES.has(i.tone)) throw new BadRequest('tone 은 good|warn|bad|info');
  }
}

export function normalize({ kind, spec, format = 'png', width, theme = 'light' }) {
  if (!KINDS.includes(kind)) throw new BadRequest(`kind 는 ${KINDS.join('|')}`);
  if (!FORMATS.includes(format)) throw new BadRequest(`format 은 ${FORMATS.join('|')}`);
  if (!THEMES.includes(theme)) throw new BadRequest(`theme 은 ${THEMES.join('|')}`);
  const w = width === undefined || width === '' ? LIMITS.widthDefault : Number(width);
  if (!Number.isInteger(w) || w < LIMITS.widthMin || w > LIMITS.widthMax) {
    throw new BadRequest(`width 는 ${LIMITS.widthMin}..${LIMITS.widthMax} 정수`);
  }
  let s = spec;
  if (typeof s === 'string') {
    if (Buffer.byteLength(s) > LIMITS.specBytes) throw new BadRequest('spec 이 너무 크다', 413);
    try { s = JSON.parse(s); } catch { throw new BadRequest('spec 이 JSON 이 아니다'); }
  }
  walk(s);
  checkShape(kind, s);
  return { kind, spec: s, format, width: w, theme };
}

// URL 용: base64url(raw deflate(JSON)). 팽창 폭탄 방지로 maxOutputLength 를 건다.
export function decodeSrc(src) {
  if (typeof src !== 'string' || !src || src.length > LIMITS.encodedChars || !/^[A-Za-z0-9_-]+$/.test(src)) {
    throw new BadRequest('src 는 base64url 이어야 하고 16KB 이하여야 한다');
  }
  let buf;
  try {
    buf = inflateRawSync(Buffer.from(src, 'base64url'), { maxOutputLength: LIMITS.specBytes });
  } catch (e) {
    throw new BadRequest(e.code === 'ERR_BUFFER_TOO_LARGE' ? 'spec 이 너무 크다' : 'src 를 풀 수 없다', e.code === 'ERR_BUFFER_TOO_LARGE' ? 413 : 400);
  }
  return buf.toString('utf8');
}

// 같은 의미의 입력은 같은 키가 되도록 spec 을 정규 JSON 으로 만들어 해시한다.
function canon(v) {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (isObj(v)) return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
}
export function cacheKey(n, engineRef) {
  return createHash('sha256').update(`${engineRef}|${n.kind}|${n.format}|${n.width}|${n.theme}|${canon(n.spec)}`).digest('hex');
}
