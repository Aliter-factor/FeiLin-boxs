import { api } from './api';

// 把同一部影片在多个片源里的结果合并成可直接播放的多条线路：
// - 分类页 / 搜索页缓存「同名影片的其他片源」
// - 详情页 / 播放器按同一份缓存并行拉取各片源详情，合并 lines
// - 每条线路带上真实来源信息，播放地址仍然来自各自片源的剧集 URL

const ALTS_PREFIX = 'feilin:alts:';
const MAX_SOURCES = 12;
const ALT_DETAIL_TIMEOUT = 6500;

const detailCache = new Map();
const detailPending = new Map();

const cacheKeyOf = (siteKey, vodId) => `${String(siteKey || '')}::${String(vodId ?? '')}`;

function normalizeSources(list) {
  const out = [];
  const seen = new Set();
  for (const raw of list || []) {
    if (!raw || !raw.siteKey || raw.vodId === undefined || raw.vodId === null || raw.vodId === '') continue;
    const k = cacheKeyOf(raw.siteKey, raw.vodId);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({
      siteKey: raw.siteKey,
      siteName: raw.siteName || raw.siteKey,
      vodId: raw.vodId,
      remarks: raw.remarks || '',
    });
  }
  return out;
}

export function readSourceGroup(siteKey, vodId) {
  try {
    const raw = sessionStorage.getItem(ALTS_PREFIX + cacheKeyOf(siteKey, vodId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return normalizeSources(parsed?.sources || []);
  } catch {
    return [];
  }
}

/** 把一组同名影片片源写到每个片源自己的缓存键下，这样从任意片源进入都能合并 */
export function storeSourceGroup(list, name = '') {
  const sources = normalizeSources(list);
  if (sources.length < 2) return;
  let payload = '';
  try {
    payload = JSON.stringify({
      name,
      sources: sources.map((s) => ({
        siteKey: s.siteKey,
        siteName: s.siteName,
        vodId: s.vodId,
        remarks: s.remarks,
      })),
    });
  } catch {
    return;
  }
  for (const s of sources) {
    try {
      sessionStorage.setItem(ALTS_PREFIX + cacheKeyOf(s.siteKey, s.vodId), payload);
    } catch {
      /* ignore quota / privacy mode */
    }
  }
}

export function invalidateMergedDetail(siteKey, vodId) {
  detailCache.delete(cacheKeyOf(siteKey, vodId));
}

function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} 超时`)), ms);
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

function lineLabel(source, line, multi) {
  const site = source.siteName || source.siteKey;
  const own = String(line?.name || '').trim();
  if (!multi) return own || site;
  if (!own) return site;
  if (own === site) return site;
  if (own.startsWith(`${site} · `)) return own;
  return `${site} · ${own}`;
}

/**
 * 读取详情并合并所有同名片源的播放线路。
 * 主片源永远排在第一位，其余片源按缓存顺序追加；失败/超时的片源直接跳过。
 */
export async function loadMergedDetail(siteKey, vodId) {
  const cacheKey = cacheKeyOf(siteKey, vodId);
  if (detailCache.has(cacheKey)) return detailCache.get(cacheKey);
  if (detailPending.has(cacheKey)) return detailPending.get(cacheKey);

  const task = (async () => {
    const primary = await api.detail.get(siteKey, vodId);
    const primarySource = {
      siteKey,
      siteName: primary?.siteName || siteKey,
      vodId: String(vodId),
      remarks: '',
    };

    const cachedAlts = readSourceGroup(siteKey, vodId);
    const sources = [primarySource];
    const seen = new Set([cacheKey]);
    for (const a of cachedAlts) {
      const k = cacheKeyOf(a.siteKey, a.vodId);
      if (seen.has(k)) continue;
      seen.add(k);
      sources.push({
        siteKey: a.siteKey,
        siteName: a.siteName || a.siteKey,
        vodId: String(a.vodId),
        remarks: a.remarks || '',
      });
      if (sources.length >= MAX_SOURCES) break;
    }
    // 把包含当前片源的完整来源表回写给所有片源键，后续从任意片源进入都能拿到同一组
    storeSourceGroup(sources, primary?.vod_name || '');

    const rest = sources.slice(1);
    if (!rest.length) {
      const only = { ...primary, sources };
      detailCache.set(cacheKey, only);
      return only;
    }

    const results = await Promise.allSettled(
      rest.map((s) =>
        withTimeout(api.detail.get(s.siteKey, s.vodId), ALT_DETAIL_TIMEOUT, s.siteName || s.siteKey)
      )
    );

    const loaded = [{ source: primarySource, detail: primary }];
    results.forEach((res, i) => {
      if (res.status === 'fulfilled' && res.value) {
        loaded.push({ source: rest[i], detail: res.value });
      }
    });
    const multi = loaded.length > 1;
    const lines = [];
    for (const { source, detail } of loaded) {
      for (const line of detail?.lines || []) {
        if (!line || !Array.isArray(line.episodes) || !line.episodes.length) continue;
        lines.push({
          ...line,
          name: lineLabel(source, line, multi),
          sourceSiteKey: source.siteKey,
          sourceVodId: source.vodId,
          sourceSiteName: source.siteName,
        });
      }
    }

    const merged = {
      ...primary,
      // 主片源没有线路时，用第一个有其他片源线路的站点名兜底
      siteName: primary?.siteName || primarySource.siteName,
      lines,
      sources: loaded.map(({ source, detail }) => ({
        ...source,
        siteName: detail?.siteName || source.siteName,
      })),
    };
    detailCache.set(cacheKey, merged);
    return merged;
  })();

  detailPending.set(cacheKey, task);
  try {
    return await task;
  } finally {
    detailPending.delete(cacheKey);
  }
}
