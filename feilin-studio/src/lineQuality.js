import { api } from './api';

// 点播线路测速与选集对齐：
// - 切线路时必须按「集名 / 集号」找到同一集，找不到就不切，避免把第 N 集播成别的集
// - 每条线路的当前集先解析成直链，再测首字节耗时与前段吞吐，最后按速度推荐最流畅线路
// - 结果按「影片 + 线路 + 集」在内存里缓存 5 分钟，详情页测完后播放器可直接复用

const QUALITY_TTL = 5 * 60 * 1000;
const qualityCache = new Map();

const GENERIC_EP = /^(正片|全集|完整版|高清|超清|蓝光|hd|bd|tc|ts|dvd|国语|中字|中文字幕|原声|抢先|枪版|正片高清|hd中字|高清中字|hd国语|国语高清)$/i;
const CN_DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

function cnNumber(s) {
  const t = String(s || '').trim();
  if (!t) return null;
  if (/^\d+$/.test(t)) return Number(t);
  let total = 0;
  let section = 0;
  let num = 0;
  let has = false;
  for (const ch of t) {
    if (CN_DIGITS[ch] !== undefined) {
      num = CN_DIGITS[ch];
      has = true;
    } else if (ch === '十') {
      section += (num || 1) * 10;
      num = 0;
      has = true;
    } else if (ch === '百') {
      section += (num || 1) * 100;
      num = 0;
      has = true;
    } else if (ch === '千') {
      section += (num || 1) * 1000;
      num = 0;
      has = true;
    } else {
      return null;
    }
  }
  if (!has) return null;
  total += section + num;
  return total;
}

export function parseEpisodeNumber(name) {
  const s = String(name || '').trim();
  if (!s) return null;
  let m = /第\s*([0-9]+(?:\.[0-9]+)?|[零〇一二两三四五六七八九十百千]+)\s*(?:集|话|話|期|回|篇|章|节)/.exec(s);
  if (m) {
    if (/^\d+(?:\.\d+)?$/.test(m[1])) return Number(m[1]);
    return cnNumber(m[1]);
  }
  m = /(?:^|[^a-z0-9])(?:ep?|episode|e)\s*[-_.]?\s*0*(\d{1,4})(?!\d)/i.exec(s);
  if (m) return Number(m[1]);
  m = /^\s*0*(\d{1,4})\s*$/.exec(s);
  if (m) return Number(m[1]);
  m = /[\[\(【]\s*0*(\d{1,4})\s*[\]\)】]/.exec(s);
  if (m) return Number(m[1]);
  m = /0*(\d{1,4})\s*(?:集|话|話|期|回)/.exec(s);
  if (m) return Number(m[1]);
  return null;
}

export function normalizeEpisodeName(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[\s·•._\-—:：,，.。!！?？/\\|()（）\[\]【】《》<>"'“”‘’]/g, '')
    .replace(/(?:超清|高清|蓝光|hd|bd|1080p|720p|4k|中字|中文字幕|国语|原声|正片)/g, '')
    .trim();
}

function isGenericEp(name) {
  const raw = String(name || '').trim();
  const s = raw.replace(/\s+/g, '');
  if (!s || GENERIC_EP.test(s)) return true;
  // “HD中字 / 国语高清 / 正片高清”这类组合标签也属于通用电影集名
  const stripped = raw
    .toLowerCase()
    .replace(/(?:超清|高清|蓝光|1080p|720p|4k|中文字幕|中字|国语|原声|正片|完整版|全集|抢先|枪版|tc|ts|dvd|hd|bd|版)/g, '')
    .replace(/[\s·•._\-—:：,，.。!！?？/\\|()（）\[\]【】]/g, '');
  return !stripped;
}

/**
 * 在候选线路的剧集列表里找到「同一集」的下标。
 * 优先精确集名，其次集号（兼容第1集 / 01 / EP1），最后只允许明显的电影单集 / 通用集名兜底。
 * 找不到就返回 -1，宁可不切也不要把集数播乱。
 */
export function matchEpisodeIndex(candidateEpisodes, targetName, targetIndex = 0) {
  const eps = candidateEpisodes || [];
  if (!eps.length) return -1;
  const name = String(targetName || '').trim();

  // 1) 集名完全一致（忽略高清 / 中字等后缀与标点空格）
  const normTarget = normalizeEpisodeName(name);
  if (normTarget) {
    const exact = [];
    eps.forEach((ep, i) => {
      if (normalizeEpisodeName(ep?.name) === normTarget) exact.push(i);
    });
    if (exact.length) {
      // 多集同名时选离原下标最近的，保证顺序稳定
      return exact.sort((a, b) => Math.abs(a - targetIndex) - Math.abs(b - targetIndex))[0];
    }
  }

  // 2) 集号一致（第3集 ↔ 03 ↔ EP3）
  const targetNum = parseEpisodeNumber(name);
  if (targetNum != null) {
    const byNum = [];
    eps.forEach((ep, i) => {
      const n = parseEpisodeNumber(ep?.name);
      if (n != null && Math.abs(n - targetNum) < 1e-6) byNum.push(i);
    });
    if (byNum.length) {
      return byNum.sort((a, b) => Math.abs(a - targetIndex) - Math.abs(b - targetIndex))[0];
    }
  }

  // 3) 通用电影集名 / 空集名：只在候选是单集或对应位置也是通用集名时兜底
  const targetGeneric = isGenericEp(name);
  if (targetGeneric) {
    if (eps.length === 1) return 0;
    if (eps[targetIndex] && isGenericEp(eps[targetIndex].name)) return targetIndex;
    const generic = eps.findIndex((ep) => isGenericEp(ep?.name));
    if (generic >= 0) return generic;
  }
  // 两边都是空集名
  if (!name) {
    if (eps.length === 1) return 0;
    if (eps[targetIndex]) return targetIndex;
  }
  return -1;
}

export function isSameEpisodeName(a, b) {
  const na = parseEpisodeNumber(a);
  const nb = parseEpisodeNumber(b);
  if (na != null && nb != null) return Math.abs(na - nb) < 1e-6;
  if (na != null || nb != null) return false;
  const na2 = normalizeEpisodeName(a);
  const nb2 = normalizeEpisodeName(b);
  if (na2 && nb2 && na2 === nb2) return true;
  return isGenericEp(a) && isGenericEp(b);
}

/** 给定目标集名称 / 下标，先在首选线路找，找不到再按顺序找其他线路 */
export function findEpisodeAcrossLines(lines, targetName, targetIndex = 0, preferredLine = 0) {
  const list = lines || [];
  const order = [];
  if (list[preferredLine]) order.push(preferredLine);
  for (let i = 0; i < list.length; i++) if (i !== preferredLine) order.push(i);
  for (const i of order) {
    const epIdx = matchEpisodeIndex(list[i]?.episodes || [], targetName, targetIndex);
    if (epIdx >= 0) return { lineIndex: i, epIndex: epIdx };
  }
  return null;
}

function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(label || '超时')), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function pool(items, limit, run) {
  const out = new Array(items.length);
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      for (;;) {
        const i = cursor++;
        if (i >= items.length) return;
        out[i] = await run(items[i], i);
      }
    })
  );
  return out;
}

async function probeUrls(urls, timeoutMs) {
  const list = [...new Set(urls.filter(Boolean))];
  if (!list.length) return {};
  if (api?.media?.probe) {
    try {
      return await api.media.probe(list, { timeout: timeoutMs });
    } catch {
      /* 落到前端兜底 */
    }
  }
  const out = {};
  await Promise.all(
    list.map(async (url) => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs * 1000);
      const started = Date.now();
      try {
        const res = await fetch(url, { signal: ctrl.signal, headers: { Range: 'bytes=0-131071' } });
        if (!res.ok && res.status !== 206) throw new Error(`HTTP ${res.status}`);
        const reader = res.body?.getReader();
        let bytes = 0;
        let firstAt = 0;
        let lastAt = 0;
        const deadline = Date.now() + 2400;
        if (reader) {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value?.length) continue;
            const now = Date.now();
            if (!firstAt) firstAt = now;
            lastAt = now;
            bytes += Math.min(value.length, 131072 - bytes);
            if (bytes >= 131072 || now >= deadline) {
              await reader.cancel().catch(() => undefined);
              break;
            }
          }
        }
        const ms = firstAt ? firstAt - started : Date.now() - started;
        const readMs = lastAt && firstAt ? Math.max(1, lastAt - firstAt) : 1;
        out[url] = { ok: bytes > 0, ms, speed: bytes ? Math.round(bytes / (readMs / 1000)) : 0, bytes };
      } catch (err) {
        out[url] = { ok: false, ms: Date.now() - started, speed: 0, error: err?.message || '网络错误' };
      } finally {
        clearTimeout(timer);
      }
    })
  );
  return out;
}

export function scoreLineResult(r) {
  if (!r?.ok) return -1;
  const speed = Number(r.speed) || 0;
  const ms = Number(r.ms) || 5000;
  const speedScore = speed > 0 ? Math.min(1, Math.log10(1 + speed / 40000) / Math.log10(28)) : 0.35;
  const latencyScore = Math.max(0, 1 - Math.min(ms, 5000) / 5000);
  return Number((speedScore * 0.78 + latencyScore * 0.22).toFixed(4));
}

export function rankLineResults(results) {
  return (results || [])
    .map((r) => ({ ...r, score: r?.ok ? scoreLineResult(r) : -1 }))
    .sort((a, b) => {
      if (a.ok !== b.ok) return a.ok ? -1 : 1;
      if (b.score !== a.score) return b.score - a.score;
      return (a.ms || 99999) - (b.ms || 99999);
    });
}

export function pickBestLine(results, excludeIndices = []) {
  const skip = new Set(excludeIndices);
  const sorted = rankLineResults(results);
  return sorted.find((r) => r.ok && r.epIndex >= 0 && !skip.has(r.index)) || null;
}

export function qualityLabel(r) {
  if (!r) return { text: '', tone: '' };
  if (r.missing) return { text: '无此集', tone: 'fail' };
  if (!r.ok) return { text: '不可用', tone: 'fail' };
  const speed = Number(r.speed) || 0;
  const ms = Number(r.ms) || 0;
  if (speed >= 700 * 1024) return { text: '极流畅', tone: 'best' };
  if (speed >= 250 * 1024) return { text: '流畅', tone: 'good' };
  if (speed > 0 && speed >= 80 * 1024) return { text: '一般', tone: 'mid' };
  if (speed > 0) return { text: '偏慢', tone: 'slow' };
  if (ms > 0 && ms <= 700) return { text: '流畅', tone: 'good' };
  if (ms > 0 && ms <= 1800) return { text: '一般', tone: 'mid' };
  return { text: '偏慢', tone: 'slow' };
}

function cacheKeyOf(scope, line, epName, epIndex) {
  const source = `${line?.sourceSiteKey || ''}:${line?.sourceVodId || ''}:${line?.name || ''}`;
  return `${scope || ''}::${source}::${normalizeEpisodeName(epName)}::${epIndex}`;
}

/**
 * 探测一部影片「当前集」在各条线路上的流畅度。
 * lines 里的每条线路会先匹配到同一集（找不到的标记 missing 不参与推荐），
 * 然后并行解析直链并测速；结果按线路原下标返回，不会改动线路顺序。
 */
export async function probeLineCandidates(
  lines,
  targetEp,
  targetIndex = 0,
  options = {}
) {
  const list = lines || [];
  const scope = options.cacheScope || '';
  const force = !!options.force;
  const results = new Array(list.length).fill(null);
  const pending = [];

  list.forEach((line, i) => {
    const eps = line?.episodes || [];
    const epIdx = targetEp ? matchEpisodeIndex(eps, targetEp.name, targetIndex) : -1;
    if (epIdx < 0) {
      results[i] = { index: i, epIndex: -1, ok: false, missing: true, error: '这条线路没有这一集' };
      return;
    }
    const lineEp = eps[epIdx];
    const key = cacheKeyOf(scope, line, lineEp?.name, epIdx);
    const hit = qualityCache.get(key);
    if (!force && hit && Date.now() - hit.at < QUALITY_TTL) {
      results[i] = { ...hit.result, index: i, epIndex: epIdx, cached: true };
      return;
    }
    pending.push({ line, i, epIdx, lineEp, key });
  });

  if (pending.length) {
    const resolveTimeout = Number(options.resolveTimeout) || 5500;
    const probeTimeout = Number(options.probeTimeout) || 4;
    const resolved = await pool(pending, 3, async (item) => {
      try {
        const res = await withTimeout(api.parse.resolve(item.lineEp.url, {}), resolveTimeout, '解析超时');
        return { ...item, parseRes: res };
      } catch (err) {
        return { ...item, error: err?.message || '解析失败' };
      }
    });

    const parsedForProbe = [];
    for (const it of resolved) {
      if (it.parseRes?.ok && it.parseRes.url) {
        parsedForProbe.push(it);
      } else {
        results[it.i] = {
          index: it.i,
          epIndex: it.epIdx,
          ok: false,
          speed: 0,
          ms: Number(it.parseRes?.ms) || 0,
          error: it.error || it.parseRes?.error || '换不出播放地址',
          rawUrl: it.lineEp.url
        };
      }
    }

    let probes = {};
    if (parsedForProbe.length) {
      const urls = parsedForProbe.map((it) => it.parseRes.url);
      try {
        probes = await withTimeout(probeUrls(urls, probeTimeout), probeTimeout * 1000 + 2500, '测速超时');
      } catch {
        probes = {};
      }
    }

    for (const it of parsedForProbe) {
      const p = probes[it.parseRes.url] || { ok: false, error: '测速没有返回结果' };
      const out = {
        index: it.i,
        epIndex: it.epIdx,
        ok: !!p.ok,
        ms: Number(p.ms) || Number(it.parseRes.ms) || 0,
        speed: Number(p.speed) || 0,
        bytes: Number(p.bytes) || 0,
        kind: p.kind || '',
        error: p.ok ? '' : p.error || '线路不可用',
        url: it.parseRes.url,
        rawUrl: it.lineEp.url,
        parseName: it.parseRes.parseName || '',
        direct: !!it.parseRes.direct
      };
      results[it.i] = out;
      qualityCache.set(it.key, { at: Date.now(), result: out });
    }
  }

  return results.map((r) => (r ? { ...r, score: r.ok ? scoreLineResult(r) : -1 } : { index: 0, ok: false }));
}

export function clearLineQualityCache() {
  qualityCache.clear();
}
