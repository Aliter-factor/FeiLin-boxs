export function cls(...args) {
  return args.filter(Boolean).join(' ');
}

export function pad2(n) {
  return String(n).padStart(2, '0');
}

/** 1:05 / 1:02:05 */
export function formatTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0 ? `${h}:${pad2(m)}:${pad2(r)}` : `${m}:${pad2(r)}`;
}

/** 01:05 / 01:02:05 — for the ticket-stub timecode */
export function timecode(sec) {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0 ? `${pad2(h)}:${pad2(m)}:${pad2(r)}` : `${pad2(m)}:${pad2(r)}`;
}

export function timeAgo(ts) {
  if (!ts) return '';
  const diff = Date.now() - ts;
  const min = Math.floor(diff / 60000);
  if (min < 1) return '刚刚';
  if (min < 60) return `${min} 分钟前`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} 小时前`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d} 天前`;
  const date = new Date(ts);
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

export function formatDate(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** Normalize a title for cross-source de-duplication and local search suggestions. */
export function normalizeTitle(name) {
  return String(name || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]/gu, '');
}

export function scoreOf(vod) {
  const n = parseFloat(vod?.vod_score);
  return Number.isFinite(n) ? n : 0;
}

export function yearOf(vod) {
  const n = parseInt(String(vod?.vod_year || '').slice(0, 4), 10);
  return Number.isFinite(n) && n > 1900 ? n : 0;
}

const BUCKET_RULES = [
  ['电影', /电影|影院|动作片|喜剧片|爱情片|科幻片|恐怖片|剧情片|战争片|纪录片|动画片|动画电影/],
  ['电视剧', /电视剧|连续剧|国产剧|港剧|台剧|韩剧|日剧|美剧|欧美剧|海外剧|泰国剧|泰剧|香港剧|台湾剧/],
  ['动漫', /动漫|动画|番剧|漫画|漫剧/],
  ['综艺', /综艺|真人秀|脱口秀/],
  ['纪录片', /纪录|纪实/],
  ['短剧', /短剧|微剧|竖屏/],
  ['体育', /体育|赛事|足球|篮球|台球/],
  ['少儿', /少儿|儿童|亲子|益智/],
];

/** Guess which browse bucket a CMS type_name belongs to (used for search facets). */
export function bucketOfTypeName(name) {
  const text = String(name || '');
  if (!text) return '其他';
  for (const [bucket, re] of BUCKET_RULES) {
    if (re.test(text)) return bucket;
  }
  return '其他';
}

export function greeting() {
  const h = new Date().getHours();
  if (h < 5) return '夜深了';
  if (h < 11) return '早上好';
  if (h < 14) return '中午好';
  if (h < 18) return '下午好';
  return '晚上好';
}

export function todayLabel() {
  const d = new Date();
  const week = ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日 · 星期${week}`;
}

export function hexToRgb(hex) {
  const m = String(hex || '').trim().match(/^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i);
  if (!m) return [255, 178, 36];
  return [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
}

export function rgba(hex, a) {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

export function luminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function isDarkText(hex) {
  return luminance(hex) > 0.36;
}

export function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

export function uid() {
  return Math.random().toString(36).slice(2, 10);
}

/** 把片源里夹带的 HTML 标签与实体（&nbsp; 等）还原成干净的纯文本 */
export function plainText(input) {
  let s = String(input || '');
  s = s.replace(/<\s*(br|\/p|\/div)\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '');
  const named = { nbsp: ' ', amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', hellip: '…', mdash: '—', ldquo: '“', rdquo: '”' };
  s = s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, code) => {
    if (code[0] === '#') {
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return named[code.toLowerCase()] ?? m;
  });
  return s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Highlight matched query tokens inside text; returns array of {text, hit} */
export function highlightParts(text, query) {
  const src = String(text || '');
  const q = String(query || '').trim();
  if (!q) return [{ text: src, hit: false }];
  const tokens = q.split(/\s+/).filter(Boolean).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!tokens.length) return [{ text: src, hit: false }];
  const re = new RegExp(`(${tokens.join('|')})`, 'ig');
  const parts = [];
  let last = 0;
  let m;
  while ((m = re.exec(src))) {
    if (m.index > last) parts.push({ text: src.slice(last, m.index), hit: false });
    parts.push({ text: m[0], hit: true });
    last = m.index + m[0].length;
    if (!m[0].length) re.lastIndex++;
  }
  if (last < src.length) parts.push({ text: src.slice(last), hit: false });
  return parts;
}