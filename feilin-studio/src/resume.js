import { normalizeTitle } from './format';
import { findEpisodeAcrossLines, matchEpisodeIndex } from './lineQuality';

/** 在片库历史里找这部片最近一条观看记录：先按源精确找，再按片名归一化找 */
export function findHistoryRecord(lib, { siteKey, vodId, title }) {
  const groups = lib?.history || [];
  const items = [];
  for (const g of groups) for (const it of g.items || []) items.push(it);
  if (!items.length) return null;
  const exact = items.find((h) => h.siteKey === siteKey && String(h.vodId) === String(vodId));
  if (exact) return exact;
  const norm = normalizeTitle(title || '');
  if (norm) {
    const group = groups.find((g) => g.key === norm || normalizeTitle(g.name || '') === norm);
    if (group?.items?.length) return group.items[0];
  }
  return null;
}

/**
 * 把观看记录映射到合并后的线路列表里。
 * 优先放在 preferredLineIndex（当前选中的线路），然后用集名 / 集号找到同一集；
 * 找不到同一集就返回 null，避免从错误的集数续播。
 */
export function mapRecordToLines(record, lines, preferredLineIndex = 0) {
  if (!record) return null;
  const list = lines || [];
  if (!list.length) return null;
  const targetName = record.epName || '';
  const targetIndex = Number.isInteger(record.epIndex) ? record.epIndex : 0;

  const tryLine = (li) => {
    if (li < 0 || !list[li]) return null;
    const epIndex = matchEpisodeIndex(list[li].episodes || [], targetName, targetIndex);
    if (epIndex < 0) return null;
    return { ...record, lineIndex: li, epIndex };
  };

  // 1) 当前选中的线路
  let mapped = tryLine(preferredLineIndex);
  if (mapped) return mapped;

  // 2) 记录里原来的片源身份对应的线路
  if (record.sourceSiteKey && record.sourceVodId) {
    const li = list.findIndex(
      (l) => l.sourceSiteKey === record.sourceSiteKey && String(l.sourceVodId) === String(record.sourceVodId)
    );
    mapped = tryLine(li);
    if (mapped) return mapped;
  }

  // 3) 所有线路里按集名 / 集号找
  const found = findEpisodeAcrossLines(list, targetName, targetIndex, preferredLineIndex);
  if (!found) return null;
  return { ...record, lineIndex: found.lineIndex, epIndex: found.epIndex };
}
