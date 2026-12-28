import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, errorText } from '../api';
import { Icon } from '../icons';
import { useApp } from '../store';
import { navigate, useRoute } from '../router';
import { bucketOfTypeName, cls, formatTime, normalizeTitle, scoreOf, yearOf } from '../format';
import { buildTitleSuggestions, expandQueries, preprocessQuery } from '../searchUtil';
import { EmptyState, ErrorState, Hi, PosterCard, Segmented, SelectMenu, SkeletonGrid, Spinner, useOutside } from '../components/ui';

const RECENT_KEY = 'feilin:recent-searches';
const HOT_FALLBACK = ['流浪地球', '庆余年', '三体', '繁花', '哪吒', '奥本海默', '疯狂动物城', '沙丘'];

function loadRecent() {
  try {
    const arr = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string').slice(0, 10) : [];
  } catch {
    return [];
  }
}
function saveRecent(list) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 10)));
  } catch {
    /* ignore */
  }
}

function relevanceOf(name, query) {
  const a = normalizeTitle(name);
  const b = normalizeTitle(query);
  if (!b) return 0;
  if (a === b) return 4;
  if (a.startsWith(b)) return 3;
  if (a.includes(b)) return 2;
  let qi = 0;
  for (let i = 0; i < a.length && qi < b.length; i++) if (a[i] === b[qi]) qi++;
  return qi === b.length ? 1 : 0;
}

/** Merge per-site results into cross-source groups by normalized title. */
function aggregate(siteResults, query) {
  const map = new Map();
  let rawCount = 0;
  for (const res of siteResults) {
    if (!res?.ok || !Array.isArray(res.list)) continue;
    for (const vod of res.list) {
      rawCount++;
      const key = normalizeTitle(vod.vod_name);
      if (!key) continue;
      let g = map.get(key);
      if (!g) {
        g = {
          key,
          name: vod.vod_name,
          year: yearOf(vod),
          pic: vod.vod_pic || '',
          score: scoreOf(vod),
          typeName: vod.type_name || '',
          buckets: new Set(),
          remarks: [],
          areas: new Set(),
          sources: [],
          relevance: relevanceOf(vod.vod_name, query),
        };
        map.set(key, g);
      }
      if (!g.pic && vod.vod_pic) g.pic = vod.vod_pic;
      if (!g.typeName && vod.type_name) g.typeName = vod.type_name;
      if (vod.type_name) g.buckets.add(bucketOfTypeName(vod.type_name));
      if (vod.vod_year && !g.year) g.year = yearOf(vod);
      if (vod.vod_area) g.areas.add(vod.vod_area);
      const sc = scoreOf(vod);
      if (sc > g.score) g.score = sc;
      if (vod.vod_remarks && !g.remarks.includes(vod.vod_remarks)) g.remarks.push(vod.vod_remarks);
      if (!g.sources.some((s) => s.siteKey === res.siteKey)) {
        g.sources.push({
          siteKey: res.siteKey,
          siteName: res.siteName,
          vodId: vod.vod_id,
          remarks: vod.vod_remarks || '',
          year: vod.vod_year || '',
          vod,
        });
      }
    }
  }
  return { groups: [...map.values()], rawCount };
}

function SiteChip({ site }) {
  const tone = site.status === 'error' ? 'is-error' : site.status === 'done' ? 'is-done' : 'is-wait';
  return (
    <span className={cls('site-chip', tone)} title={site.message || ''}>
      <i className="site-dot" />
      <span className="site-chip-name">{site.siteName}</span>
      {site.status === 'done' && <em>{site.count}</em>}
      {site.status === 'error' && <Icon name="alert" size={12} />}
      {site.status === 'pending' && <Spinner size={11} />}
    </span>
  );
}

export default function Search() {
  const route = useRoute();
  const q = route.query.q || '';
  const settings = useApp((s) => s.settings) || {};
  const homeCache = useApp((s) => s.homeCache);
  const toast = useApp((s) => s.toast);

  const [input, setInput] = useState(q);
  const [phase, setPhase] = useState('idle'); // idle | running | done
  const [sites, setSites] = useState({}); // key -> site state
  const [siteOrder, setSiteOrder] = useState([]);
  const [results, setResults] = useState([]);
  const [elapsed, setElapsed] = useState(0);
  const [recent, setRecent] = useState(loadRecent);
  const [suggestTitles, setSuggestTitles] = useState([]);
  const [localPool, setLocalPool] = useState([]);
  const [focused, setFocused] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const [activeKw, setActiveKw] = useState('');

  const [typeFilter, setTypeFilter] = useState('全部');
  const [yearFilter, setYearFilter] = useState('全部');
  const [sourceFilter, setSourceFilter] = useState(() => new Set());
  const [sort, setSort] = useState('relevance');
  const [view, setView] = useState(settings.searchView || 'grid');

  const runIdRef = useRef(0);
  const queryRef = useRef(q);
  const currentWdRef = useRef(q);
  const inputRef = useRef(null);
  const boxRef = useRef(null);
  const startedRef = useRef(0);
  const subscribedRef = useRef(false);

  queryRef.current = q;

  useEffect(() => {
    setInput(q);
  }, [q]);

  useOutside(boxRef, () => setFocused(false), focused);

  // 本地片名池：片库 + 首页片单，用于输入时的软搜索建议
  useEffect(() => {
    let alive = true;
    const pool = [];
    const seen = new Set();
    const push = (it) => {
      const k = normalizeTitle(it.name) + '|' + (it.siteKey || '');
      if (!it.name || seen.has(k)) return;
      seen.add(k);
      pool.push(it);
    };
    for (const sec of homeCache?.sections || []) {
      for (const it of sec.items || []) {
        push({
          name: it.vod_name,
          pic: it.vod_pic,
          year: it.vod_year,
          typeName: it.type_name,
          siteKey: it.siteKey,
          vodId: String(it.vod_id ?? ''),
          siteName: it.siteName,
          source: '片单',
        });
      }
    }
    if (alive) setLocalPool(pool.slice());
    api.library
      .get()
      .then((lib) => {
        if (!alive) return;
        const withLib = pool.slice();
        for (const h of lib.history || []) {
          for (const rec of h.items || []) {
            withLib.push({
              name: rec.name,
              pic: rec.pic,
              year: '',
              typeName: '',
              siteKey: rec.siteKey,
              vodId: String(rec.vodId ?? ''),
              siteName: rec.siteName,
              source: '观看记录',
            });
          }
        }
        for (const f of lib.favorites || []) {
          withLib.push({
            name: f.name,
            pic: f.pic,
            year: f.year,
            typeName: '',
            siteKey: f.siteKey,
            vodId: String(f.vodId ?? ''),
            siteName: f.siteName,
            source: '收藏',
          });
        }
        setLocalPool(withLib);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [homeCache]);

  // 软搜索建议：输入时实时匹配片库/片单片名 + 最近搜索/热词
  const suggestions = useMemo(() => {
    const raw = input.trim();
    if (!raw) return [];
    const clean = preprocessQuery(raw);
    const list = [];
    const titles = buildTitleSuggestions(raw, localPool, 6);
    for (const t of titles) {
      list.push({
        type: 'vod',
        key: t.key,
        label: t.name,
        sub: [t.year, t.typeName, t.siteName || t.source].filter(Boolean).join(' · ') || t.source || '影片',
        pic: t.pic,
        run: () => {
          if (t.siteKey && t.vodId) navigate(`/detail/${encodeURIComponent(t.siteKey)}/${encodeURIComponent(t.vodId)}`);
          else submit(t.name);
        },
      });
    }
    const lower = clean.toLowerCase();
    const words = [];
    for (const w of [...recent, ...HOT_FALLBACK]) {
      if (words.some((x) => x.label === w)) continue;
      if (normalizeTitle(w).includes(normalizeTitle(clean)) && w !== raw) {
        words.push({ type: 'kw', key: 'kw:' + w, label: w, sub: '相关搜索', run: () => submit(w) });
      }
    }
    list.push(...words.slice(0, 3));
    // 片库/热度词里没有直接匹配时，用预处理后的候选词兜底，面板不会空着
    if (list.length === 0) {
      const variants = expandQueries(raw);
      const first = variants[0] || clean || raw;
      list.push({
        type: 'kw',
        key: 'kw:' + first,
        label: first,
        sub: first === raw ? '直接搜索这个词' : '已自动规范写法（繁→简、去符号/空格）',
        run: () => submit(first),
      });
      for (const v of variants.slice(1)) {
        if (list.length >= 4) break;
        list.push({ type: 'kw', key: 'kw:' + v, label: v, sub: '换个写法也能试试', run: () => submit(v) });
      }
    } else if (clean && clean !== raw && !list.some((x) => x.label === clean)) {
      list.unshift({
        type: 'kw',
        key: 'kw:' + clean,
        label: clean,
        sub: '已自动规范写法，按这个词搜索',
        run: () => submit(clean),
      });
    }
    return list.slice(0, 8);
  }, [input, localPool, recent]);

  const showSuggest = focused && input.trim().length > 0;

  useEffect(() => {
    const focus = () => inputRef.current?.focus();
    window.addEventListener('focus-search-input', focus);
    return () => window.removeEventListener('focus-search-input', focus);
  }, []);

  useEffect(() => {
    if (!q) inputRef.current?.focus();
  }, [q]);

  // library suggestions when idle
  useEffect(() => {
    if (q) return;
    let alive = true;
    api.library
      .get()
      .then((lib) => {
        if (!alive) return;
        const names = new Set();
        for (const h of lib.history || []) if (h.name && names.size < 10) names.add(h.name);
        for (const f of lib.favorites || []) if (f.name && names.size < 12) names.add(f.name);
        setSuggestTitles([...names]);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [q]);

  // ticking elapsed time while searching
  useEffect(() => {
    if (phase !== 'running') return;
    const t = setInterval(() => setElapsed(Date.now() - startedRef.current), 120);
    return () => clearInterval(t);
  }, [phase]);

  const pushRecent = useCallback((kw) => {
    const next = [kw, ...loadRecent().filter((x) => x !== kw)].slice(0, 10);
    saveRecent(next);
    setRecent(next);
  }, []);

  const startSearch = useCallback(
    async (keyword) => {
      const rawKw = String(keyword || '').trim();
      const candidates = expandQueries(rawKw);
      if (!candidates.length) return;
      const runId = ++runIdRef.current;
      pushRecent(candidates[0]);
      startedRef.current = Date.now();
      setElapsed(0);
      setResults([]);
      setTypeFilter('全部');
      setYearFilter('全部');
      setSourceFilter(new Set());
      setSort('relevance');
      setPhase('running');
      setSites({});
      setSiteOrder([]);
      setActiveKw(candidates[0]);

      // optimistic pending chips from enabled searchable sites
      try {
        const allSites = await api.sites.list();
        if (runId !== runIdRef.current) return;
        const targets = (allSites || []).filter((s) => s.enabled && s.searchable && !s.unsupported);
        const init = {};
        const order = [];
        for (const s of targets) {
          init[s.key] = { siteKey: s.key, siteName: s.name, status: 'pending', count: 0, message: '' };
          order.push(s.key);
        }
        setSites(init);
        setSiteOrder(order);
      } catch {
        /* ignore */
      }

      if (!subscribedRef.current) {
        subscribedRef.current = true;
        api.search.onProgress((p) => {
          if (runId !== runIdRef.current) return;
          if (p.wd !== currentWdRef.current) return;
          setResults((prev) => {
            if (prev.some((r) => r.siteKey === p.result.siteKey)) return prev;
            return [...prev, p.result];
          });
          setSites((prev) => ({
            ...prev,
            [p.result.siteKey]: {
              siteKey: p.result.siteKey,
              siteName: p.result.siteName,
              status: p.result.ok ? 'done' : 'error',
              count: p.result.list?.length || 0,
              message: p.result.message || '',
              ms: p.result.ms,
            },
          }));
          setSiteOrder((prev) => (prev.includes(p.result.siteKey) ? prev : [...prev, p.result.siteKey]));
        });
      }

      // 依次尝试候选词：原词没结果时自动用去空格 / 去后缀 / 首词再搜一次
      try {
        let list = [];
        let usedKw = candidates[0];
        let totalMs = 0;
        for (let i = 0; i < candidates.length; i++) {
          const kw = candidates[i];
          if (runId !== runIdRef.current) return;
          currentWdRef.current = kw;
          if (i > 0) {
            setResults([]);
            setActiveKw(kw);
          }
          const res = await api.search.run(kw, { limitPerSite: Number(settings.searchLimit) || 30 });
          if (runId !== runIdRef.current) return;
          list = res?.results || [];
          totalMs += res?.ms || 0;
          usedKw = kw;
          const hitCount = list.reduce((n, r) => n + (r.ok ? r.list?.length || 0 : 0), 0);
          if (hitCount > 0) break;
        }
        setResults(list);
        setSites((prev) => {
          const next = { ...prev };
          for (const r of list) {
            next[r.siteKey] = {
              siteKey: r.siteKey,
              siteName: r.siteName,
              status: r.ok ? 'done' : 'error',
              count: r.list?.length || 0,
              message: r.message || '',
              ms: r.ms,
            };
          }
          return next;
        });
        setSiteOrder(list.map((r) => r.siteKey));
        setActiveKw(usedKw);
        setElapsed(totalMs || Date.now() - startedRef.current);
        setPhase('done');
      } catch (err) {
        if (runId !== runIdRef.current) return;
        toast('搜索出错：' + errorText(err), 'error');
        setPhase('done');
      }
    },
    [pushRecent, settings.searchLimit, toast]
  );

  // run whenever route query changes
  useEffect(() => {
    if (!q) {
      runIdRef.current++;
      setPhase('idle');
      setResults([]);
      setSites({});
      setSiteOrder([]);
      setActiveKw('');
      return;
    }
    startSearch(q);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const submit = (kw) => {
    const raw = String(kw ?? input).trim();
    if (!raw) {
      inputRef.current?.focus();
      return;
    }
    const text = preprocessQuery(raw);
    setFocused(false);
    setActiveIdx(-1);
    inputRef.current?.blur?.();
    if (text === q) startSearch(text);
    else navigate(`/search?q=${encodeURIComponent(text)}`);
  };

  const cancel = () => {
    api.search.cancel();
    runIdRef.current++;
    setPhase('done');
    toast('已取消本次搜索');
  };

  // -------- derived ----------
  const siteList = useMemo(() => siteOrder.map((k) => sites[k]).filter(Boolean), [siteOrder, sites]);
  const doneCount = siteList.filter((s) => s.status === 'done' || s.status === 'error').length;
  const okCount = siteList.filter((s) => s.status === 'done').length;
  const errCount = siteList.filter((s) => s.status === 'error').length;

  const { groups, rawCount } = useMemo(() => aggregate(results, q), [results, q]);

  const facets = useMemo(() => {
    const types = new Map();
    const years = new Map();
    const sources = new Map();
    for (const g of groups) {
      const b = [...g.buckets][0] || '其他';
      types.set(b, (types.get(b) || 0) + 1);
      const y = g.year ? String(g.year) : '未知';
      if (y !== '未知') years.set(y, (years.get(y) || 0) + 1);
      for (const s of g.sources) sources.set(s.siteKey, (sources.get(s.siteKey) || 0) + 1);
    }
    const yearList = [...years.entries()].sort((a, b) => Number(b[0]) - Number(a[0]));
    return { types: [...types.entries()].sort((a, b) => b[1] - a[1]), years: yearList, sources: [...sources.entries()] };
  }, [groups]);

  const filtered = useMemo(() => {
    let list = groups.filter((g) => {
      if (typeFilter !== '全部' && !g.buckets.has(typeFilter)) return false;
      if (yearFilter !== '全部' && String(g.year || '未知') !== yearFilter) return false;
      if (sourceFilter.size && !g.sources.some((s) => sourceFilter.has(s.siteKey))) return false;
      return true;
    });
    const cmp = {
      relevance: (a, b) => b.relevance - a.relevance || b.sources.length - a.sources.length || b.score - a.score || b.year - a.year,
      sources: (a, b) => b.sources.length - a.sources.length || b.relevance - a.relevance || b.score - a.score,
      score: (a, b) => b.score - a.score || b.relevance - a.relevance || b.year - a.year,
      year: (a, b) => b.year - a.year || b.relevance - a.relevance || b.score - a.score,
      name: (a, b) => a.name.localeCompare(b.name, 'zh-CN'),
    }[sort];
    list = [...list].sort(cmp);
    return list;
  }, [groups, typeFilter, yearFilter, sourceFilter, sort]);

  const openGroup = (g, src) => {
    const s = src || g.sources[0];
    if (!s) return;
    try {
      sessionStorage.setItem(
        `feilin:alts:${s.siteKey}::${s.vodId}`,
        JSON.stringify({
          name: g.name,
          sources: g.sources.map((x) => ({ siteKey: x.siteKey, siteName: x.siteName, vodId: x.vodId, remarks: x.remarks })),
        })
      );
    } catch {
      /* ignore */
    }
    navigate(`/detail/${encodeURIComponent(s.siteKey)}/${encodeURIComponent(String(s.vodId))}`);
  };

  const toggleSource = (key) => {
    setSourceFilter((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const changeView = (v) => {
    setView(v);
    useApp.getState().patchSettings({ searchView: v });
  };

  const hotKeywords = useMemo(() => {
    const names = [];
    for (const s of homeCache?.sections || []) {
      for (const it of s.items || []) {
        if (it.vod_name && !names.includes(it.vod_name)) names.push(it.vod_name);
        if (names.length >= 8) break;
      }
      if (names.length >= 8) break;
    }
    return names.length ? names : HOT_FALLBACK;
  }, [homeCache]);

  const hasGroups = groups.length > 0;
  const showFilters = hasGroups || phase === 'running';

  return (
    <div className="page page-search">
      <div className="search-head">
        <h1 className="page-title">聚合搜索</h1>
        <p className="page-desc">一次输入，同时检索全部已启用的影视源，自动合并同名影片，并标出每个源的线路。</p>
      </div>
      <div className="search-bar-wrap" ref={boxRef}>
        <form
          className="search-box"
          onSubmit={(e) => {
            e.preventDefault();
            if (showSuggest && activeIdx >= 0 && suggestions[activeIdx]) {
              suggestions[activeIdx].run();
            } else {
              submit();
            }
          }}
        >
          <span className="search-box-ico">
            <Icon name="search" size={21} />
          </span>
          <input
            ref={inputRef}
            className="search-input"
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              setActiveIdx(-1);
            }}
            onFocus={() => setFocused(true)}
            onKeyDown={(e) => {
              if (!showSuggest || !suggestions.length) {
                if (e.key === 'Escape') {
                  setInput('');
                  setFocused(false);
                }
                return;
              }
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIdx((i) => (i + 1) % suggestions.length);
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIdx((i) => (i - 1 + suggestions.length) % suggestions.length);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setFocused(false);
                setActiveIdx(-1);
              }
            }}
            placeholder="输入片名、剧名、演员或关键词…"
            spellCheck={false}
            autoComplete="off"
            aria-label="搜索关键词"
          />
          {input && (
            <button type="button" className="search-clear" aria-label="清空关键词" onClick={() => { setInput(''); setActiveIdx(-1); inputRef.current?.focus(); }}>
              <Icon name="x" size={15} />
            </button>
          )}
          <button type="submit" className="btn btn-primary search-submit">
            开始搜索
          </button>
        </form>

        {showSuggest && (
          <div className="search-suggest" role="listbox" aria-label="搜索建议">
            <div className="suggest-head">
              <Icon name="sparkle" size={12} /> 猜你想搜
              <span>来自片库与今日片单</span>
            </div>
            {suggestions.map((s, i) => (
              <button
                key={s.key}
                type="button"
                role="option"
                aria-selected={i === activeIdx}
                className={cls('suggest-row', i === activeIdx && 'is-active')}
                onMouseEnter={() => setActiveIdx(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => s.run()}
              >
                {s.pic ? (
                  <img className="suggest-pic" src={s.pic} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} />
                ) : (
                  <span className="suggest-ico">
                    <Icon name={s.type === 'vod' ? 'film' : 'search'} size={15} />
                  </span>
                )}
                <span className="suggest-main">
                  <strong><Hi text={s.label} query={input.trim()} /></strong>
                  <em>{s.sub}</em>
                </span>
                {s.type === 'vod' ? <Icon name="chevronRight" size={15} /> : <span className="suggest-go">搜索</span>}
              </button>
            ))}
            <button
              type="button"
              className="suggest-row suggest-all"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => submit()}
            >
              <span className="suggest-ico">
                <Icon name="search" size={15} />
              </span>
              <span className="suggest-main">
                <strong>搜索「{preprocessQuery(input)}」的全部片源</strong>
                <em>同时检索所有已启用影视源</em>
              </span>
              <Icon name="arrowRight" size={15} />
            </button>
          </div>
        )}
      </div>

      {!q && (
        <div className="search-idle">
          {recent.length > 0 && (
            <section className="chip-block">
              <div className="chip-block-head">
                <h2><Icon name="clock" size={15} /> 最近搜索</h2>
                <button type="button" className="link-btn" onClick={() => { saveRecent([]); setRecent([]); }}>
                  清空
                </button>
              </div>
              <div className="chip-wrap">
                {recent.map((kw) => (
                  <button key={kw} type="button" className="kw-chip" onClick={() => submit(kw)}>
                    <Icon name="clock" size={13} /> {kw}
                  </button>
                ))}
              </div>
            </section>
          )}
          {suggestTitles.length > 0 && (
            <section className="chip-block">
              <div className="chip-block-head">
                <h2><Icon name="bookmark" size={15} /> 从片库接着搜</h2>
              </div>
              <div className="chip-wrap">
                {suggestTitles.map((kw) => (
                  <button key={kw} type="button" className="kw-chip" onClick={() => submit(kw)}>
                    <Icon name="film" size={13} /> {kw}
                  </button>
                ))}
              </div>
            </section>
          )}
          <section className="chip-block">
            <div className="chip-block-head">
              <h2><Icon name="bolt" size={15} /> 试试这些</h2>
            </div>
            <div className="chip-wrap">
              {hotKeywords.map((kw) => (
                <button key={kw} type="button" className="kw-chip is-hot" onClick={() => submit(kw)}>
                  {kw}
                </button>
              ))}
            </div>
          </section>
          <div className="search-tips">
            <div className="tip-row"><kbd>/</kbd><span>在任意页面按 / 直接回到搜索</span></div>
            <div className="tip-row"><kbd>Ctrl</kbd> + <kbd>K</kbd><span>呼出快速命令面板</span></div>
            <div className="tip-row"><kbd>Esc</kbd><span>在输入框里清空关键词</span></div>
          </div>
        </div>
      )}

      {q && (
        <>
          <div className="search-status">
            <div className="status-main">
              {phase === 'running' ? (
                <>
                  <Spinner size={16} />
                  <span>
                    正在搜索「<strong>{activeKw || preprocessQuery(q)}</strong>」 · 已响应 {doneCount}/{Math.max(siteList.length, doneCount)} 个片源 · 已找到 {rawCount} 条
                  </span>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={cancel}>取消</button>
                </>
              ) : (
                <>
                  <Icon name="check" size={16} />
                  <span>
                    「<strong>{activeKw || q}</strong>」共找到 <strong>{filtered.length}</strong> 部
                    {filtered.length !== groups.length ? `（筛选自 ${groups.length} 部）` : ''} · 来自 {okCount || 1} 个片源 · 原始 {rawCount} 条 · {(elapsed / 1000).toFixed(1)}s
                    {activeKw && activeKw !== preprocessQuery(q) && (
                      <em className="search-retry-note">原词无结果，已自动按「{activeKw}」重试</em>
                    )}
                  </span>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => startSearch(q)}>
                    <Icon name="refresh" size={14} /> 重新搜索
                  </button>
                </>
              )}
            </div>
            {siteList.length > 0 && (
              <div className="site-chips">
                {siteList.map((s) => (
                  <SiteChip key={s.siteKey} site={s} />
                ))}
              </div>
            )}
            {phase === 'running' && (
              <div className="search-progress">
                <i style={{ width: `${siteList.length ? (doneCount / siteList.length) * 100 : 8}%` }} />
              </div>
            )}
          </div>

          {showFilters && (hasGroups || (phase === 'done' && okCount > 0)) && (
            <div className="filter-bar">
              <div className="filter-row">
                <span className="filter-label">类型</span>
                <div className="filter-chips">
                  <button type="button" className={cls('fchip', typeFilter === '全部' && 'is-active')} onClick={() => setTypeFilter('全部')}>
                    全部 <em>{groups.length}</em>
                  </button>
                  {facets.types.map(([t, n]) => (
                    <button key={t} type="button" className={cls('fchip', typeFilter === t && 'is-active')} onClick={() => setTypeFilter(t)}>
                      {t} <em>{n}</em>
                    </button>
                  ))}
                </div>
              </div>
              {facets.years.length > 0 && (
                <div className="filter-row">
                  <span className="filter-label">年份</span>
                  <div className="filter-chips">
                    <button type="button" className={cls('fchip', yearFilter === '全部' && 'is-active')} onClick={() => setYearFilter('全部')}>
                      全部
                    </button>
                    {facets.years.slice(0, 9).map(([y, n]) => (
                      <button key={y} type="button" className={cls('fchip', yearFilter === y && 'is-active')} onClick={() => setYearFilter(y)}>
                        {y} <em>{n}</em>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="filter-row">
                <span className="filter-label">片源</span>
                <div className="filter-chips">
                  <button type="button" className={cls('fchip', sourceFilter.size === 0 && 'is-active')} onClick={() => setSourceFilter(new Set())}>
                    全部
                  </button>
                  {facets.sources.map(([key, n]) => {
                    const name = sites[key]?.siteName || key;
                    return (
                      <button key={key} type="button" className={cls('fchip', sourceFilter.has(key) && 'is-active')} onClick={() => toggleSource(key)}>
                        {name} <em>{n}</em>
                      </button>
                    );
                  })}
                </div>
                <div className="filter-tail">
                  {(typeFilter !== '全部' || yearFilter !== '全部' || sourceFilter.size > 0) && (
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => {
                        setTypeFilter('全部');
                        setYearFilter('全部');
                        setSourceFilter(new Set());
                      }}
                    >
                      清除筛选
                    </button>
                  )}
                  <SelectMenu
                    ariaLabel="排序方式"
                    value={sort}
                    onChange={setSort}
                    options={[
                      { value: 'relevance', label: '最相关' },
                      { value: 'sources', label: '片源最多' },
                      { value: 'score', label: '评分最高' },
                      { value: 'year', label: '年份最新' },
                      { value: 'name', label: '片名排序' },
                    ]}
                  />
                  <Segmented
                    ariaLabel="结果视图"
                    size="sm"
                    value={view}
                    onChange={changeView}
                    options={[
                      { value: 'grid', icon: 'grid', title: '海报网格' },
                      { value: 'list', icon: 'list', title: '紧凑列表' },
                    ]}
                  />
                </div>
              </div>
            </div>
          )}

          {phase === 'running' && !hasGroups && <SkeletonGrid count={12} />}

          {phase === 'done' && !hasGroups && okCount === 0 && errCount > 0 && (
            <ErrorState
              title="所有片源都没能完成搜索"
              message={siteList.map((s) => `${s.siteName}：${s.message || '失败'}`).join('；')}
              onRetry={() => startSearch(q)}
              retryText="重新搜索"
            />
          )}

          {phase === 'done' && !hasGroups && (okCount > 0 || errCount === 0) && (
            <EmptyState
              title={`没有找到「${q}」`}
              text="换个更短的关键词试试；也可以检查是否有拼写误差，或到设置里启用更多可搜索的影视源。"
              art="hero"
              actions={
                <>
                  <button type="button" className="btn btn-primary" onClick={() => startSearch(q)}>
                    <Icon name="refresh" size={15} /> 重试
                  </button>
                  <button type="button" className="btn btn-soft" onClick={() => navigate('/browse')}>
                    <Icon name="compass" size={15} /> 去分类片库逛逛
                  </button>
                </>
              }
            />
          )}

          {hasGroups && filtered.length === 0 && (
            <EmptyState
              small
              title="当前筛选条件下没有影片"
              text="放宽年份或片源筛选再看看。"
              art={null}
              actions={
                <button
                  type="button"
                  className="btn btn-soft"
                  onClick={() => {
                    setTypeFilter('全部');
                    setYearFilter('全部');
                    setSourceFilter(new Set());
                  }}
                >
                  清除全部筛选
                </button>
              }
            />
          )}

          {filtered.length > 0 && view === 'grid' && (
            <div className="poster-grid search-grid">
              {filtered.map((g) => (
                <PosterCard
                  key={g.key}
                  vod={{ vod_name: g.name, vod_pic: g.pic, vod_year: g.year || '', type_name: g.typeName, vod_score: g.score || '', vod_remarks: g.remarks[0] || '' }}
                  badge={g.sources.length > 1 ? `${g.sources.length} 源` : g.sources[0]?.siteName}
                  onClick={() => openGroup(g)}
                  sub={
                    <>
                      {g.year > 0 && <span>{g.year}</span>}
                      <span>{g.typeName || [...g.buckets][0] || '影视'}</span>
                      <span className="pcard-source">{g.sources.length > 1 ? `${g.sources.length} 个片源` : g.sources[0]?.siteName}</span>
                    </>
                  }
                />
              ))}
            </div>
          )}

          {filtered.length > 0 && view === 'list' && (
            <div className="result-list">
              {filtered.map((g) => (
                <button key={g.key} type="button" className="result-row" onClick={() => openGroup(g)}>
                  <div className="result-poster">
                    <img src={g.pic} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                    <Icon name="reel" size={26} />
                  </div>
                  <div className="result-main">
                    <div className="result-title">
                      <strong><Hi text={g.name} query={q} /></strong>
                      {g.year > 0 && <span className="badge badge-year">{g.year}</span>}
                      {g.score > 0 && <span className="badge badge-score">{g.score.toFixed(1)} 分</span>}
                      {g.sources.length > 1 && <span className="badge badge-amber">{g.sources.length} 个片源</span>}
                    </div>
                    <div className="result-meta">
                      {g.typeName || [...g.buckets][0] || '影视'}
                      {g.remarks.length > 0 && ` · ${g.remarks.slice(0, 3).join(' / ')}`}
                    </div>
                    <div className="result-sources">
                      {g.sources.map((s) => (
                        <span
                          key={s.siteKey}
                          className="src-pill"
                          role="button"
                          tabIndex={0}
                          title={`直接在 ${s.siteName} 打开`}
                          onClick={(e) => {
                            e.stopPropagation();
                            openGroup(g, s);
                          }}
                        >
                          {s.siteName}
                          {s.remarks ? ` · ${s.remarks}` : ''}
                        </span>
                      ))}
                    </div>
                  </div>
                  <Icon name="chevronRight" size={18} />
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}