import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, errorText } from '../api';
import { Icon } from '../icons';
import { useApp } from '../store';
import { hrefOf, navigate, useRoute } from '../router';
import { cls, normalizeTitle, bucketOfTypeName, scoreOf, yearOf } from '../format';
import { EmptyState, ErrorState, PosterCard, Segmented, SelectMenu, SkeletonGrid, Spinner } from '../components/ui';
import { IS_LOW_TIER } from '../deviceProfile';

const AREAS = ['大陆', '香港', '台湾', '美国', '韩国', '日本', '英国', '法国', '泰国', '印度'];
const CURRENT_YEAR = new Date().getFullYear();
const YEARS = Array.from({ length: 9 }, (_, i) => String(CURRENT_YEAR - i));

/* ------------------------------------------------------------------ *
 * 分类片库页缓存 + 预取
 * - 切页 / 切筛选时如果命中缓存：立刻换页，不再整页骨架屏
 * - 未命中缓存但已有上一页数据：保留旧卡片并压暗 + 顶部进度条，等新数据回来再替换
 * - 当前页加载完成后，空闲时预取下一页，点「下一页」基本秒开
 * ------------------------------------------------------------------ */
const PAGE_TTL = 2 * 60 * 1000;
const pageCache = new Map(); // key -> { data, at }
const pageInflight = new Map(); // key -> Promise<data>

function pageKeyOf(args) {
  return [args.bucket, args.sub, args.page, args.year, args.area].join('|');
}

function fetchPage(key, args) {
  const hit = pageCache.get(key);
  if (hit && Date.now() - hit.at < PAGE_TTL) return Promise.resolve(hit.data);
  if (pageInflight.has(key)) return pageInflight.get(key);
  const task = api.category
    .browse(args.bucket, args.sub, args.page, { year: args.year, area: args.area })
    .then((res) => {
      pageCache.set(key, { data: res, at: Date.now() });
      if (pageCache.size > 28) pageCache.delete(pageCache.keys().next().value);
      pageInflight.delete(key);
      return res;
    })
    .catch((err) => {
      pageInflight.delete(key);
      throw err;
    });
  pageInflight.set(key, task);
  return task;
}

export default function Browse() {
  const route = useRoute();
  const toast = useApp((s) => s.toast);
  const settings = useApp((s) => s.settings) || {};
  const [categories, setCategories] = useState(null);
  const [catError, setCatError] = useState('');
  const [catLoading, setCatLoading] = useState(true);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [pendingPage, setPendingPage] = useState(1);
  const [error, setError] = useState('');
  const [view, setView] = useState(settings.browseView || 'grid');
  const reqRef = useRef(0);
  const dataRef = useRef(null);
  dataRef.current = data;
  const prefetchTimerRef = useRef(0);

  const q = route.query;
  const bucket = q.bucket || '';
  const sub = q.sub || '';
  const page = Math.max(1, parseInt(q.page || '1', 10) || 1);
  const year = q.year || '';
  const area = q.area || '';
  const sort = q.sort || 'default';
  const site = q.site || '';

  const setQuery = useCallback(
    (patch, replace = true) => {
      const next = { bucket, sub, page: page > 1 ? page : '', year, area, sort: sort === 'default' ? '' : sort, site, ...patch };
      if (patch.page === 1) next.page = '';
      if (patch.sub === '' || patch.sub == null) next.sub = '';
      if ('bucket' in patch || 'sub' in patch || 'year' in patch || 'area' in patch) {
        if (!('page' in patch)) next.page = '';
      }
      navigate(hrefOf('/browse', next), { replace });
    },
    [bucket, sub, page, year, area, sort, site]
  );

  const loadCategories = useCallback(async () => {
    setCatLoading(true);
    setCatError('');
    try {
      const list = await api.category.list();
      setCategories(list || []);
      if ((!list || !list.length) && !bucket) setCatError('没有可用的分类片源。请确认已启用苹果CMS 类型的影视源。');
    } catch (err) {
      setCatError(errorText(err));
    } finally {
      setCatLoading(false);
    }
  }, [bucket]);

  useEffect(() => {
    loadCategories();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const currentBucket = useMemo(() => {
    if (!categories || !categories.length) return null;
    return categories.find((c) => c.name === bucket) || categories[0];
  }, [categories, bucket]);

  // normalize URL when no bucket or invalid bucket / sub
  useEffect(() => {
    if (!currentBucket) return;
    const keep = { year, area, sort: sort === 'default' ? '' : sort, site };
    if (!bucket) {
      navigate(hrefOf('/browse', { ...keep, bucket: currentBucket.name }), { replace: true });
    } else if (currentBucket.name !== bucket) {
      navigate(hrefOf('/browse', { bucket: currentBucket.name }), { replace: true });
    } else if (sub && !currentBucket.subs.some((s) => s.name === sub)) {
      navigate(hrefOf('/browse', { ...keep, bucket: currentBucket.name }), { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentBucket, bucket, sub]);

  const bucketName = currentBucket?.name || '';

  function schedulePrefetch(res, args) {
    const total = res?.pageCount || 1;
    const targets = [];
    if (args.page < Math.min(total, 80)) targets.push({ ...args, page: args.page + 1 });
    if (args.page > 1) targets.push({ ...args, page: args.page - 1 });
    if (!targets.length) return;
    clearTimeout(prefetchTimerRef.current);
    prefetchTimerRef.current = setTimeout(() => {
      for (const t of targets) {
        const k = pageKeyOf(t);
        if (pageCache.has(k)) continue;
        fetchPage(k, t).catch(() => {});
      }
    }, 900);
  }

  useEffect(() => {
    if (!bucketName) return;
    const args = { bucket: bucketName, sub, page, year, area };
    const key = pageKeyOf(args);
    const id = ++reqRef.current;
    setPendingPage(page);
    setError('');
    clearTimeout(prefetchTimerRef.current);

    const cached = pageCache.get(key);
    if (cached && Date.now() - cached.at < PAGE_TTL) {
      // 命中预取缓存：直接换页，不出现任何加载态
      setData(cached.data);
      setLoading(false);
      setRefreshing(false);
      schedulePrefetch(cached.data, args);
      return;
    }

    if (dataRef.current) setRefreshing(true);
    else setLoading(true);

    fetchPage(key, args)
      .then((res) => {
        if (id !== reqRef.current) return;
        setData(res);
        setRefreshing(false);
        setLoading(false);
        schedulePrefetch(res, args);
      })
      .catch((err) => {
        if (id !== reqRef.current) return;
        setError(errorText(err));
        if (!dataRef.current) setData(null);
        setRefreshing(false);
        setLoading(false);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bucketName, sub, page, year, area]);

  useEffect(() => () => clearTimeout(prefetchTimerRef.current), []);

  const sites = useMemo(() => data?.results || [], [data]);

  // 跨片源合并同名影片：同一部片子只占一张卡片，片源挂在 groups.sources 里
  const items = useMemo(() => {
    const groups = [];
    const byName = new Map();
    for (const r of sites) {
      if (!r.ok) continue;
      for (const vod of r.list || []) {
        const norm = normalizeTitle(vod.vod_name);
        if (!norm) continue;
        const y = yearOf(vod);
        const bk = bucketOfTypeName(vod.type_name);
        const bucket = bk === '其他' ? '' : bk;
        let bucketList = byName.get(norm);
        if (!bucketList) {
          bucketList = [];
          byName.set(norm, bucketList);
        }
        // 同名但年份明显不同（翻拍）或类型不同（电影/剧版）的不合并
        let g = bucketList.find(
          (x) => !(y && x.year && y !== x.year) && !(bucket && x.bucket && bucket !== x.bucket)
        );
        if (!g) {
          const sc = scoreOf(vod);
          g = {
            key: `g${groups.length}`,
            name: vod.vod_name || '',
            norm,
            year: y || 0,
            bucket,
            typeName: vod.type_name || '',
            pic: vod.vod_pic || '',
            score: sc || 0,
            remarks: vod.vod_remarks || '',
            sources: [],
            order: groups.length,
          };
          groups.push(g);
          bucketList.push(g);
        }
        if (!g.pic && vod.vod_pic) g.pic = vod.vod_pic;
        if (!g.year && y) g.year = y;
        if (!g.bucket && bucket) g.bucket = bucket;
        if (!g.typeName && vod.type_name) g.typeName = vod.type_name;
        const sc = scoreOf(vod);
        if (sc > g.score) g.score = sc;
        if (!g.remarks && vod.vod_remarks) g.remarks = vod.vod_remarks;
        if (!g.sources.some((s) => s.siteKey === r.siteKey)) {
          g.sources.push({
            siteKey: r.siteKey,
            siteName: r.siteName,
            vodId: vod.vod_id,
            remarks: vod.vod_remarks || '',
            year: vod.vod_year || '',
            vod,
          });
        }
      }
    }

    let list = groups.map((g) => {
      // 选了片源筛选时，详情默认打开那个片源；否则优先挑有封面的源
      const rep =
        (site && g.sources.find((s) => s.siteKey === site)) ||
        g.sources.find((s) => s.vod?.vod_pic) ||
        g.sources[0];
      const vod = {
        ...rep.vod,
        vod_name: g.name,
        vod_pic: g.pic || rep.vod.vod_pic || '',
        vod_year: g.year ? String(g.year) : rep.vod.vod_year || '',
        type_name: g.typeName || rep.vod.type_name || '',
        vod_score: g.score || rep.vod.vod_score || '',
        vod_remarks: g.remarks || rep.vod.vod_remarks || '',
        siteKey: rep.siteKey,
        siteName: rep.siteName,
        vod_id: rep.vodId,
      };
      return { ...g, rep, vod, sourceCount: g.sources.length };
    });

    if (site) list = list.filter((g) => g.sources.some((s) => s.siteKey === site));
    const cmp = {
      year: (a, b) => yearOf(b.vod) - yearOf(a.vod),
      score: (a, b) => scoreOf(b.vod) - scoreOf(a.vod),
      name: (a, b) => String(a.vod.vod_name).localeCompare(String(b.vod.vod_name), 'zh-CN'),
    }[sort];
    if (cmp) list = [...list].sort(cmp);
    return list;
  }, [sites, site, sort]);

  const openGroup = (g, src) => {
    const s = src || g.rep;
    if (!s) return;
    if (g.sources.length > 1) {
      try {
        sessionStorage.setItem(
          `feilin:alts:${s.siteKey}::${s.vodId}`,
          JSON.stringify({
            name: g.name,
            sources: g.sources.map((x) => ({
              siteKey: x.siteKey,
              siteName: x.siteName,
              vodId: x.vodId,
              remarks: x.remarks,
            })),
          })
        );
      } catch {
        /* ignore */
      }
    }
    navigate(`/detail/${encodeURIComponent(s.siteKey)}/${encodeURIComponent(String(s.vodId))}`);
  };

  const okCount = sites.filter((r) => r.ok).length;
  const failMsgs = sites.filter((r) => !r.ok).map((r) => `${r.siteName}：${r.message}`);
  const hasActiveFilter = Boolean(year || area || site || sort !== 'default' || sub);

  const changeView = (v) => {
    setView(v);
    useApp.getState().patchSettings({ browseView: v });
  };

  const changePage = (p) => {
    setQuery({ page: p }, false);
    document.querySelector('.content')?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const totalPages = data?.pageCount || 1;
  const pageNumbers = useMemo(() => {
    const out = [];
    const from = Math.max(1, page - 2);
    const to = Math.min(totalPages, from + 4);
    for (let i = Math.max(1, to - 4); i <= to; i++) out.push(i);
    return out;
  }, [page, totalPages]);

  if (catLoading && !categories) {
    return (
      <div className="page page-browse">
        <div className="page-head">
          <h1 className="page-title">分类片库</h1>
          <p className="page-desc">按类型、年份、地区筛选全部片源，像翻节目单一样找片子。</p>
        </div>
        <SkeletonGrid count={15} />
      </div>
    );
  }

  if (catError && !categories?.length) {
    return (
      <div className="page page-browse">
        <div className="page-head">
          <h1 className="page-title">分类片库</h1>
        </div>
        <ErrorState title="分类没能加载出来" message={catError} onRetry={loadCategories} />
      </div>
    );
  }

  return (
    <div className="page page-browse">
      <div className="page-head">
        <h1 className="page-title">分类片库</h1>
        <p className="page-desc">按类型、年份、地区筛选全部片源，像翻节目单一样找片子。</p>
      </div>

      <div className="bucket-tabs" role="tablist" aria-label="一级分类">
        {(categories || []).map((c) => (
          <button
            key={c.name}
            type="button"
            role="tab"
            aria-selected={bucketName === c.name}
            className={cls('bucket-tab', bucketName === c.name && 'is-active')}
            onClick={() => setQuery({ bucket: c.name, sub: '', page: 1, site: '' })}
          >
            <strong>{c.name}</strong>
            <em>{c.subs.length} 个子类</em>
          </button>
        ))}
      </div>

      {currentBucket && (
        <div className="sub-row">
          <span className="filter-label">子类</span>
          <div className="filter-chips">
            <button type="button" className={cls('fchip', !sub && 'is-active')} onClick={() => setQuery({ sub: '', page: 1 })}>
              全部
            </button>
            {currentBucket.subs.map((s) => (
              <button key={s.name} type="button" className={cls('fchip', sub === s.name && 'is-active')} onClick={() => setQuery({ sub: s.name, page: 1 })}>
                {s.name}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="filter-bar">
        <div className="filter-row">
          <span className="filter-label">年份</span>
          <div className="filter-chips">
            <button type="button" className={cls('fchip', !year && 'is-active')} onClick={() => setQuery({ year: '', page: 1 })}>
              全部
            </button>
            {YEARS.map((y) => (
              <button key={y} type="button" className={cls('fchip', year === y && 'is-active')} onClick={() => setQuery({ year: year === y ? '' : y, page: 1 })}>
                {y}
              </button>
            ))}
          </div>
        </div>
        <div className="filter-row">
          <span className="filter-label">地区</span>
          <div className="filter-chips">
            <button type="button" className={cls('fchip', !area && 'is-active')} onClick={() => setQuery({ area: '', page: 1 })}>
              全部
            </button>
            {AREAS.map((a) => (
              <button key={a} type="button" className={cls('fchip', area === a && 'is-active')} onClick={() => setQuery({ area: area === a ? '' : a, page: 1 })}>
                {a}
              </button>
            ))}
          </div>
          <div className="filter-tail">
            {hasActiveFilter && (
              <button type="button" className="link-btn" onClick={() => setQuery({ sub: '', year: '', area: '', sort: 'default', site: '', page: 1 })}>
                清除筛选
              </button>
            )}
            <SelectMenu
              ariaLabel="按片源筛选"
              value={site}
              onChange={(v) => setQuery({ site: v, page: 1 })}
              options={[
                { value: '', label: '全部片源' },
                ...sites.map((r) => ({
                  value: r.siteKey,
                  label: `${r.siteName}（${r.ok ? r.list?.length || 0 : '失败'}）`,
                })),
              ]}
            />
            <SelectMenu
              ariaLabel="排序方式"
              value={sort}
              onChange={(v) => setQuery({ sort: v })}
              options={[
                { value: 'default', label: '默认排序' },
                { value: 'year', label: '年份最新' },
                { value: 'score', label: '评分最高' },
                { value: 'name', label: '片名排序' },
              ]}
            />
            <Segmented
              ariaLabel="视图切换"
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

      {sites.length > 0 && (
        <div className="browse-meta">
          <span>
            {bucketName}
            {sub ? ` / ${sub}` : ''}
            {year ? ` · ${year}` : ''}
            {area ? ` · ${area}` : ''}
            {' '}· 第 {page} / {totalPages} 页 · {items.length} 部
          </span>
          <div className="browse-sites">
            {sites.map((r) => (
              <span key={r.siteKey} className={cls('site-mini', r.ok ? 'is-ok' : 'is-fail')} title={r.message || ''}>
                <i />
                {r.siteName}
                {r.ok ? ` ${r.list?.length || 0}` : ' 失败'}
              </span>
            ))}
          </div>
        </div>
      )}

      {refreshing && (
        <div className="browse-loading" role="status">
          <span className="browse-loading-line"><i /></span>
          <span className="browse-loading-text">
            <Spinner size={13} /> 正在载入第 {pendingPage} 页，先保留当前内容，马上换页…
          </span>
        </div>
      )}

      {loading && !data && <SkeletonGrid count={18} />}

      {error && !data && (
        <ErrorState
          title="这一页没能加载出来"
          message={error}
          onRetry={() => setQuery({ page }, false)}
          retryText="重试"
        />
      )}

      {error && data && (
        <div className="browse-inline-error">
          <Icon name="alert" size={15} />
          <span>第 {pendingPage} 页没加载出来：{error}</span>
          <button type="button" className="btn btn-soft btn-sm" onClick={() => setQuery({ page }, false)}>
            <Icon name="refresh" size={13} /> 重试
          </button>
        </div>
      )}

      {!loading && !refreshing && !error && items.length === 0 && (
        <EmptyState
          title="这个筛选下没有片子"
          text={failMsgs.length && okCount === 0 ? `片源返回了错误：${failMsgs.join('；')}` : '把年份或地区放宽一些，或者换个子类看看。'}
          art="hero"
          actions={
            <>
              {hasActiveFilter && (
                <button type="button" className="btn btn-primary" onClick={() => setQuery({ sub: '', year: '', area: '', sort: 'default', site: '', page: 1 })}>
                  清除筛选条件
                </button>
              )}
              <button type="button" className="btn btn-soft" onClick={() => changePage(1)}>
                <Icon name="refresh" size={15} /> 重新加载
              </button>
            </>
          }
        />
      )}

      {!error && items.length > 0 && view === 'grid' && (
        <div className={cls('poster-grid browse-grid', refreshing && 'is-stale')} aria-busy={refreshing}>
          {items.map((g, i) => {
            const vod = g.vod;
            const n = g.sources.length;
            return (
              <PosterCard
                key={g.key}
                vod={vod}
                eager={i < 6 && !IS_LOW_TIER}
                onClick={() => openGroup(g)}
                badge={n > 1 ? `${n} 源` : g.rep.siteName}
                sub={
                  <>
                    <span>{vod.vod_year || '—'}</span>
                    {vod.type_name && <span>{vod.type_name}</span>}
                  </>
                }
              />
            );
          })}
        </div>
      )}

      {!error && items.length > 0 && view === 'list' && (
        <div className={cls('result-list', refreshing && 'is-stale')} aria-busy={refreshing}>
          {items.map((g) => {
            const vod = g.vod;
            const n = g.sources.length;
            return (
              <button key={g.key} type="button" className="result-row" onClick={() => openGroup(g)}>
                <div className="result-poster">
                  <img src={vod.vod_pic} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                  <Icon name="reel" size={26} />
                </div>
                <div className="result-main">
                  <div className="result-title">
                    <strong>{vod.vod_name}</strong>
                    {yearOf(vod) > 0 && <span className="badge badge-year">{vod.vod_year}</span>}
                    {scoreOf(vod) > 0 && <span className="badge badge-score">{Number(vod.vod_score).toFixed(1)} 分</span>}
                    {n > 1 && <span className="badge badge-amber">{n} 个片源</span>}
                  </div>
                  <div className="result-meta">
                    {[vod.type_name, vod.vod_area, vod.vod_remarks].filter(Boolean).join(' · ') || '暂无简介信息'}
                  </div>
                  <div className="result-sources">
                    <span className="src-pill" title={n > 1 ? g.sources.map((s) => s.siteName).join(' / ') : g.rep.siteName}>
                      {n > 1
                        ? `${g.sources.slice(0, 2).map((s) => s.siteName).join(' / ')}${n > 2 ? ` 等 ${n} 源` : ''}`
                        : g.rep.siteName}
                    </span>
                  </div>
                </div>
                <Icon name="chevronRight" size={18} />
              </button>
            );
          })}
        </div>
      )}

      {totalPages > 1 && !loading && !refreshing && (
        <div className="pager">
          <button type="button" className="btn btn-soft btn-sm" disabled={page <= 1} onClick={() => changePage(page - 1)}>
            <Icon name="chevronLeft" size={15} /> 上一页
          </button>
          <div className="pager-nums">
            {pageNumbers[0] > 1 && (
              <>
                <button type="button" className="pager-num" onClick={() => changePage(1)}>1</button>
                {pageNumbers[0] > 2 && <span className="pager-gap">…</span>}
              </>
            )}
            {pageNumbers.map((n) => (
              <button key={n} type="button" className={cls('pager-num', n === page && 'is-active')} onClick={() => changePage(n)}>
                {n}
              </button>
            ))}
            {pageNumbers[pageNumbers.length - 1] < totalPages && (
              <>
                {pageNumbers[pageNumbers.length - 1] < totalPages - 1 && <span className="pager-gap">…</span>}
                <button type="button" className="pager-num" onClick={() => changePage(totalPages)}>{totalPages}</button>
              </>
            )}
          </div>
          <button type="button" className="btn btn-soft btn-sm" disabled={page >= totalPages} onClick={() => changePage(page + 1)}>
            下一页 <Icon name="chevronRight" size={15} />
          </button>
        </div>
      )}
    </div>
  );
}