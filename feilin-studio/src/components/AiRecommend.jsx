import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import { Icon } from '../icons';
import { PosterCard } from './ui';
import { AI_MOODS, buildRecommendations, buildRecommendationsFromVods } from '../recommend';

/**
 * 每个心情优先去拉取的「真实片源」分类。
 * 能拉到（配置的 CMS 采集源有返回）就用真实片源候选池打分；
 * 拉不到 / 全部超时 / 没有可用分类时，自动降级回本地首页片单引擎。
 */
const MOOD_SOURCES = {
  all: [
    { bucket: '电影', sub: '动作' },
    { bucket: '电视剧', sub: '国产' },
    { bucket: '动漫', sub: '日本' },
  ],
  relax: [
    { bucket: '电影', sub: '喜剧' },
    { bucket: '综艺', sub: '大陆' },
  ],
  hype: [
    { bucket: '电影', sub: '动作' },
    { bucket: '电影', sub: '科幻' },
  ],
  brain: [
    { bucket: '电影', sub: '恐怖' },
    { bucket: '电视剧', sub: '欧美' },
  ],
  heal: [
    { bucket: '动漫', sub: '日本' },
    { bucket: '电影', sub: '动画' },
  ],
  family: [
    { bucket: '电影', sub: '动画' },
    { bucket: '动漫', sub: '国产' },
  ],
  anime: [
    { bucket: '动漫', sub: '日本' },
    { bucket: '动漫', sub: '国产' },
  ],
};

const POOL_TTL = 3 * 60 * 1000;
const poolCache = new Map(); // mood -> { vods, at }
const poolInflight = new Map(); // mood -> Promise<Vod[]>

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    Promise.resolve(promise).then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      }
    );
  });
}

function flatten(pageResults) {
  const out = [];
  for (const r of pageResults || []) {
    if (!r || !r.ok) continue;
    for (const vod of r.list || []) {
      if (vod && vod.vod_id && vod.vod_name) out.push(vod);
    }
  }
  return out;
}

async function fetchRealPool(moodId) {
  const cached = poolCache.get(moodId);
  if (cached && Date.now() - cached.at < POOL_TTL) return cached.vods;
  if (poolInflight.has(moodId)) return poolInflight.get(moodId);

  const task = (async () => {
    let categories = [];
    try {
      categories = (await withTimeout(api.category.list(), 9000)) || [];
    } catch {
      categories = [];
    }
    const targets = [];
    for (const want of MOOD_SOURCES[moodId] || []) {
      const bucket = categories.find((c) => c.name === want.bucket);
      if (!bucket) continue;
      const hasSub = bucket.subs?.some((s) => s.name === want.sub);
      targets.push({ bucket: want.bucket, sub: hasSub ? want.sub : bucket.subs?.[0]?.name || '' });
    }
    if (!targets.length && categories.length) {
      targets.push({ bucket: categories[0].name, sub: categories[0].subs?.[0]?.name || '' });
    }

    const jobs = [];
    // 「综合推荐」同时借首页真实片单做候选池（本身也是从配置片源接口实时抓取）
    if (moodId === 'all') {
      jobs.push(
        withTimeout(api.home.sections(false), 9000)
          .then((secs) => flatten((secs || []).map((s) => ({ ok: true, list: s.items || [] }))))
          .catch(() => [])
      );
    }
    for (const t of targets) {
      jobs.push(
        withTimeout(api.category.browse(t.bucket, t.sub, 1), 14000)
          .then((res) => flatten(res?.results || []))
          .catch(() => [])
      );
    }
    const lists = await Promise.all(jobs);
    const vods = lists.flat();
    if (vods.length) {
      poolCache.set(moodId, { vods, at: Date.now() });
    }
    return vods;
  })().finally(() => {
    poolInflight.delete(moodId);
  });

  poolInflight.set(moodId, task);
  return task;
}

export default function AiRecommend({ sections, lib }) {
  const [mood, setMood] = useState(() => {
    try {
      return localStorage.getItem('feilin.aiMood') || 'all';
    } catch {
      return 'all';
    }
  });
  const [batch, setBatch] = useState(0);
  const [engine, setEngine] = useState('local'); // local | loading | real
  const [realPool, setRealPool] = useState(null);
  const moodRef = useRef(mood);
  moodRef.current = mood;

  const loadReal = useCallback((m) => {
    const cached = poolCache.get(m);
    if (cached && Date.now() - cached.at < POOL_TTL) {
      setRealPool(cached.vods);
      setEngine('real');
      return;
    }
    setRealPool(null);
    setEngine('loading');
    fetchRealPool(m)
      .then((vods) => {
        if (moodRef.current !== m) return;
        if (vods && vods.length) {
          setRealPool(vods);
          setEngine('real');
        } else {
          setEngine('local');
        }
      })
      .catch(() => {
        if (moodRef.current === m) setEngine('local');
      });
  }, []);

  useEffect(() => {
    loadReal(mood);
  }, [mood, loadReal]);

  const rec = useMemo(() => {
    if (realPool && realPool.length) {
      return buildRecommendationsFromVods(realPool, { lib: lib || {}, mood, batch, limit: 6 });
    }
    return buildRecommendations({ sections: sections || [], lib: lib || {}, mood, batch, limit: 6 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [realPool, sections, lib, mood, batch]);

  if (!rec.poolSize) return null;

  const pickMood = (id) => {
    setMood(id);
    setBatch(0);
    try {
      localStorage.setItem('feilin.aiMood', id);
    } catch {
      /* ignore */
    }
  };

  const shuffle = () => {
    setBatch((b) => b + 1);
    // 上一轮没连上真实片源时，换一批顺便再试一次
    if (engine === 'local') loadReal(moodRef.current);
  };

  const engineText =
    engine === 'real'
      ? `真实片源 · 已分析 ${rec.poolSize} 部`
      : engine === 'loading'
        ? `本地片单引擎 · 已分析 ${rec.poolSize} 部 · 正在联网补充真实片源…`
        : `本地片单引擎 · 已分析 ${rec.poolSize} 部`;

  const moodName = AI_MOODS.find((m) => m.id === mood)?.name || '看';

  return (
    <section className="home-ai" aria-label="菲林 AI 推荐">
      <div className="ai-glow" aria-hidden="true" />
      <div className="ai-head">
        <div className="ai-lead">
          <div className="ai-kicker">
            <span className="ai-pill">
              <Icon name="sparkle" size={13} /> 菲林 AI 推荐
            </span>
            <span className="ai-engine">
              {engine === 'real' && <i className="ai-live-dot" />}
              {engineText}
            </span>
          </div>
          <h2>{mood === 'all' ? '今晚看什么？菲林替你排好了' : `今晚想${moodName}？这几部正合适`}</h2>
          <p className="ai-summary">{rec.summary}</p>
          {rec.tastes.length > 0 && (
            <div className="ai-tastes">
              <span>你的口味标签</span>
              {rec.tastes.map((t) => (
                <em key={t}>#{t}</em>
              ))}
            </div>
          )}
        </div>
        <div className="ai-side">
          <img className="ai-mascot" src="./assets/img/feilin-hero.png" alt="" draggable={false} />
          <button type="button" className="btn btn-soft btn-sm ai-shuffle" onClick={shuffle}>
            <Icon name="refresh" size={14} /> 换一批
          </button>
        </div>
      </div>

      <div className="ai-moods" role="tablist" aria-label="按心情筛选推荐">
        {AI_MOODS.map((m) => (
          <button
            key={m.id}
            type="button"
            role="tab"
            aria-selected={mood === m.id}
            title={m.hint}
            className={'ai-mood' + (mood === m.id ? ' is-active' : '')}
            onClick={() => pickMood(m.id)}
          >
            {m.name}
          </button>
        ))}
      </div>

      <div className="ai-grid">
        {rec.picks.map((p) => (
          <div className="ai-pick" key={`${p.vod.siteKey}::${p.vod.vod_id}`}>
            <PosterCard
              vod={p.vod}
              badge={`${p.match}% 契合`}
              sub={
                <>
                  {p.vod.vod_year && <span>{p.vod.vod_year}</span>}
                  {p.vod.type_name && <span>{p.vod.type_name}</span>}
                  {p.vod.siteName && <span className="pcard-source">{p.vod.siteName}</span>}
                </>
              }
            />
            <div className="ai-why" title={p.reasons.join(' · ')}>
              <Icon name="sparkle" size={11} />
              <span>{p.reasons.join(' · ')}</span>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}