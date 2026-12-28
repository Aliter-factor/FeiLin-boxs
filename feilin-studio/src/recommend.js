// 菲林 AI 推荐：本地内容画像 + 多维打分，完全离线运行，不依赖任何外部接口。
// 输入：首页各分区片单（候选池）、片库（在看 / 收藏）、心情偏好
// 输出：排序后的推荐条目（含匹配度与可读的推荐理由）、用户口味画像摘要

export const AI_MOODS = [
  { id: 'all', name: '综合推荐', hint: '按你的口味均衡搭配', keywords: [] },
  {
    id: 'relax',
    name: '放松一下',
    hint: '喜剧、爱情、轻松下饭',
    keywords: ['喜剧', '搞笑', '爱情', '家庭', '动画', '音乐', '治愈', '温情', '轻松', '甜', '综艺', '真人秀', '脱口秀'],
  },
  {
    id: 'hype',
    name: '燃起来',
    hint: '动作、科幻、肾上腺素',
    keywords: ['动作', '战争', '冒险', '科幻', '武侠', '惊险', '灾难', '犯罪', '运动', '悬疑', '奇幻'],
  },
  {
    id: 'brain',
    name: '烧脑悬疑',
    hint: '悬疑、犯罪、反转',
    keywords: ['悬疑', '惊悚', '犯罪', '推理', '剧情', '科幻', '恐怖', '谍战', '纪实'],
  },
  {
    id: 'heal',
    name: '治愈系',
    hint: '动画、家庭、温柔故事',
    keywords: ['动画', '动漫', '番', '家庭', '剧情', '奇幻', '纪录', '治愈', '爱情', '少儿', '音乐', '日本'],
  },
  {
    id: 'family',
    name: '合家欢',
    hint: '一家人都能看',
    keywords: ['动画', '喜剧', '家庭', '奇幻', '少儿', '冒险', '综艺'],
  },
  {
    id: 'anime',
    name: '追番',
    hint: '日漫、国漫、动画电影',
    keywords: ['动画', '动漫', '番', '日漫', '国漫', '少儿', '奇幻'],
  },
];

const STOP_TOKENS = new Set(['片', '剧', '电影', '电视剧', '视频', '高清', '其他', '其它', '未知', '综艺片', '动漫片']);
const norm = (s) =>
  String(s || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]/gu, '');

export function tokensOf(vod, sectionTitle) {
  const out = new Set();
  const push = (raw) => {
    String(raw || '')
      .split(/[·,，/、|\s]+/)
      .map((t) => t.trim())
      .filter((t) => t && t.length <= 8 && !STOP_TOKENS.has(t))
      .forEach((t) => out.add(t));
  };
  push(vod?.type_name);
  // 分区标题里也藏着题材，例如「电影 · 动作片」「动漫 · 日本」
  if (sectionTitle) {
    const parts = String(sectionTitle).split(/[·・]/).map((s) => s.trim());
    if (parts.length > 1) push(parts.slice(1).join(' '));
    push(parts[0]);
  }
  return [...out];
}

function dedupeCandidates(sections) {
  const pool = [];
  const seen = new Set();
  let order = 0;
  for (const sec of sections || []) {
    const items = sec.items || [];
    items.forEach((vod, idx) => {
      if (!vod || !vod.vod_id || !vod.siteKey) return;
      const key = norm(vod.vod_name);
      if (!key) return;
      const prev = seen.has(key) ? pool.find((p) => p.key === key) : null;
      if (prev) {
        // 同一部片出现在多个分区：保留信息更全、评分更高的那条，并累加曝光热度
        if ((vod.vod_score || 0) > (prev.vod.vod_score || 0)) prev.vod = vod;
        prev.heat += 1;
        return;
      }
      seen.add(key);
      pool.push({
        key,
        vod,
        sectionTitle: sec.title || '',
        sectionIndex: order,
        rowIndex: idx,
        heat: 1,
      });
    });
    order += 1;
  }
  return pool;
}

function moodScore(vod, sectionTitle, mood) {
  if (!mood || !mood.keywords?.length) return { score: 0, hit: '' };
  const hay = `${vod.type_name || ''} ${sectionTitle || ''} ${vod.vod_name || ''}`;
  let hit = '';
  for (const kw of mood.keywords) {
    if (hay.includes(kw)) {
      hit = kw;
      break;
    }
  }
  if (!hit) return { score: 0, hit: '' };
  // 类型字段直接命中比片名里带字更可信
  const strong = String(vod.type_name || '').includes(hit) || String(sectionTitle || '').includes(hit);
  return { score: strong ? 3.2 : 1.6, hit };
}

/**
 * @param {object} opts
 * @param {Array} opts.sections 首页分区
 * @param {{favorites?: Array, history?: Array}} opts.lib 片库
 * @param {string} opts.mood 心情 id
 * @param {number} opts.batch 换一批的批次号
 */
export function buildRecommendations({ sections, lib, mood = 'all', batch = 0, limit = 6 }) {
  const pool = dedupeCandidates(sections);
  return rankPool(pool, { lib, mood, batch, limit });
}

/** 用真实片源接口返回的影片列表直接构建推荐池（跨源按片名去重） */
export function buildRecommendationsFromVods(vods, { lib, mood = 'all', batch = 0, limit = 6 } = {}) {
  const pool = [];
  const seen = new Map();
  (vods || []).forEach((vod, idx) => {
    if (!vod || !vod.vod_id || !vod.siteKey) return;
    const key = norm(vod.vod_name);
    if (!key) return;
    const prev = seen.get(key);
    if (prev) {
      if ((Number(vod.vod_score) || 0) > (Number(prev.vod.vod_score) || 0)) prev.vod = vod;
      prev.heat += 1;
      return;
    }
    const p = { key, vod, sectionTitle: vod.type_name || '', sectionIndex: 0, rowIndex: idx, heat: 1 };
    seen.set(key, p);
    pool.push(p);
  });
  return rankPool(pool, { lib, mood, batch, limit });
}

function rankPool(pool, { lib, mood = 'all', batch = 0, limit = 6 }) {
  const favorites = lib?.favorites || [];
  const history = lib?.history || [];
  const moodDef = AI_MOODS.find((m) => m.id === mood) || AI_MOODS[0];

  const byName = new Map(pool.map((p) => [p.key, p]));
  const watched = new Set();
  const taste = new Map(); // token → weight
  const addTaste = (tokens, weight) => {
    for (const t of tokens) taste.set(t, (taste.get(t) || 0) + weight);
  };

  // 1) 在看：越近的权重越高，并通过同名条目补齐类型
  history.forEach((group, i) => {
    const rec = group.items?.[0] || group;
    const key = norm(rec.name || group.name);
    if (key) watched.add(key);
    const hit = byName.get(key);
    const recency = Math.max(0.5, 1.6 - i * 0.18);
    if (hit) addTaste(tokensOf(hit.vod, hit.sectionTitle), 2.2 * recency);
  });

  // 2) 收藏：更明确的偏好
  favorites.forEach((fav) => {
    const key = norm(fav.name);
    if (key) watched.add(key);
    const hit = byName.get(key);
    if (hit) addTaste(tokensOf(hit.vod, hit.sectionTitle), 3);
  });

  // 3) 兜底画像：在看/收藏都没命中当前片单时，至少用全片单里评分高的题材做弱画像
  if (taste.size === 0) {
    const topRated = [...pool]
      .filter((p) => (p.vod.vod_score || 0) >= 7)
      .sort((a, b) => (b.vod.vod_score || 0) - (a.vod.vod_score || 0))
      .slice(0, 12);
    topRated.forEach((p) => addTaste(tokensOf(p.vod, p.sectionTitle), 0.35));
  }

  const topTokens = [...taste.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([t]) => t);

  // 4) 逐条打分
  const maxRow = Math.max(1, ...pool.map((p) => p.rowIndex + 1));
  const scored = pool.map((p) => {
    const vod = p.vod;
    const tokens = tokensOf(vod, p.sectionTitle);
    const rating = Number(vod.vod_score) || 0;
    const year = parseInt(vod.vod_year, 10) || 0;
    const nowYear = new Date().getFullYear();

    let score = 8; // 基础分
    const reasons = [];

    // 口味匹配
    let tasteHit = '';
    let tasteGain = 0;
    for (const t of tokens) {
      const w = taste.get(t) || 0;
      if (w > tasteGain) {
        tasteGain = w;
        tasteHit = t;
      }
    }
    if (tasteGain > 0) {
      score += Math.min(4.5, tasteGain * 1.2);
      if (tasteHit && topTokens.includes(tasteHit)) reasons.push({ kind: 'taste', text: `你常看「${tasteHit}」` });
    }

    // 心情匹配：选了具体心情时，题材对不对口优先于历史口味
    const ms = moodScore(vod, p.sectionTitle, moodDef);
    if (moodDef.id === 'all') {
      /* 综合推荐不加心情分 */
    } else if (ms.hit) {
      score += 4.2 + ms.score;
      reasons.push({ kind: 'mood', text: `「${ms.hit}」对味` });
    } else {
      score -= 4.5;
    }

    // 口碑
    if (rating >= 8) {
      score += 3.4;
      reasons.push({ kind: 'score', text: `${rating.toFixed(1)} 分好口碑` });
    } else if (rating >= 7) {
      score += 2.2;
      reasons.push({ kind: 'score', text: `${rating.toFixed(1)} 分` });
    } else if (rating >= 6) {
      score += 0.8;
    }

    // 新鲜度
    if (year >= nowYear) {
      score += 1.6;
      reasons.push({ kind: 'fresh', text: `${year} 新片` });
    } else if (year === nowYear - 1) {
      score += 1.0;
    } else if (year && year <= nowYear - 20) {
      score += 0.5;
    }

    // 片单位置：越靠前越是当前热门/最新
    score += 1.5 - ((p.rowIndex + 1) / maxRow) * 1.2;
    score += Math.min(1.2, (p.heat - 1) * 0.6);
    if (vod.vod_remarks && /HD|高清|中字|国语|更新|全集|完结/.test(vod.vod_remarks)) score += 0.4;

    // 已经看过的片不推，换一批时做温和的轮换扰动
    if (watched.has(p.key)) score -= 100;

    return { ...p, tokens, rating, year, score, reasons, tasteHit };
  });

  scored.sort((a, b) => b.score - a.score);

  // 5) 多样性：同一主类型最多 2 部，避免整屏都是同一种
  const valid = scored.filter((s) => s.score > -50);
  const poolTarget = Math.max(limit * 3, 18);
  const picked = [];
  const pickedKeys = new Set();
  const typeCount = new Map();
  for (const item of valid) {
    if (picked.length >= poolTarget) break;
    const mainType = tokensOf(item.vod, '')[0] || '其他';
    const used = typeCount.get(mainType) || 0;
    if (used >= 2) continue;
    picked.push({ ...item, mainType });
    pickedKeys.add(item.key);
    typeCount.set(mainType, used + 1);
  }
  // 如果多样性限制导致池子不够，放开补满（按 key 去重，避免重复卡片）
  if (picked.length < poolTarget) {
    for (const item of valid) {
      if (picked.length >= poolTarget) break;
      if (pickedKeys.has(item.key)) continue;
      pickedKeys.add(item.key);
      picked.push({ ...item, mainType: tokensOf(item.vod, '')[0] || '其他' });
    }
  }

  // 6) 换一批：在头部候选里按批次轮转
  const rotate = (arr, n) => {
    if (!arr.length) return arr;
    const k = ((n % arr.length) + arr.length) % arr.length;
    return [...arr.slice(k), ...arr.slice(0, k)];
  };
  // 同类型最多 2 部的限制在轮转后保持：这里对头部 12 条循环移位
  const head = rotate(picked.slice(0, Math.min(18, picked.length)), batch * limit);
  const finalPicks = head.slice(0, limit).map((item) => {
    const match = Math.max(55, Math.min(99, Math.round(62 + item.score * 1.7 + (item.rating >= 7 ? 4 : 0))));
    let reasons = item.reasons.slice(0, 2).map((r) => r.text);
    if (!reasons.length) {
      reasons = [item.year >= new Date().getFullYear() ? '今日新上架' : '今日片单精选'];
    }
    return {
      vod: item.vod,
      match,
      reasons,
      primaryReason: reasons[0],
      score: item.score,
    };
  });

  // 7) 画像摘要（给标题下方的一句话）
  const tasteText = topTokens.length ? topTokens.slice(0, 2).map((t) => `「${t}」`).join('、') : '';
  let summary = '';
  if (!history.length && !favorites.length) {
    summary = '你还没有观看记录，菲林先按评分、新鲜度和题材多样性，从今日片单里挑了几部试片。';
  } else if (tasteText) {
    const bits = [];
    if (history.length) bits.push(`正在追 ${history.length} 部`);
    if (favorites.length) bits.push(`收藏 ${favorites.length} 部`);
    summary = `根据你${bits.join('、')}的记录，以及偏爱的 ${tasteText} 题材，从今日 ${pool.length} 部片单里筛出了这几部。`;
  } else {
    summary = `结合你 ${history.length} 条观看记录与 ${favorites.length} 部收藏，从今日 ${pool.length} 部片单里按口碑和新鲜度挑选。`;
  }

  return {
    picks: finalPicks,
    summary,
    tastes: topTokens,
    poolSize: pool.length,
    mood: moodDef.id,
  };
}