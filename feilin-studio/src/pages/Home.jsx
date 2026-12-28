import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorText } from '../api';
import { Icon } from '../icons';
import { useApp } from '../store';
import { navigate } from '../router';
import { cls, formatTime, greeting, timeAgo, todayLabel } from '../format';
import { EmptyState, Poster, PosterCard, SkeletonCard, Spinner } from '../components/ui';
import AiRecommend from '../components/AiRecommend';
import { IS_MOBILE } from '../mobile';

function watchHref(rec) {
  return `/watch/${encodeURIComponent(rec.siteKey)}/${encodeURIComponent(String(rec.vodId))}?line=${rec.lineIndex ?? 0}&ep=${rec.epIndex ?? 0}&name=${encodeURIComponent(rec.name || '')}&pic=${encodeURIComponent(rec.pic || '')}`;
}

function WatchCard({ rec, onRemove }) {
  const [hover, setHover] = useState(false);
  const dur = rec.duration || 0;
  const pos = rec.position || 0;
  const pct = dur > 0 ? Math.min(1, pos / dur) : 0;
  return (
    <div
      className="watch-card"
      role="button"
      tabIndex={0}
      onClick={() => navigate(watchHref(rec))}
      onKeyDown={(e) => e.key === 'Enter' && navigate(watchHref(rec))}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <div className="watch-poster">
        <Poster vod={{ vod_pic: rec.pic, name: rec.name }} size="mini" />
        <span className="watch-play">
          <Icon name="play" size={18} />
        </span>
      </div>
      <div className="watch-info">
        <div className="watch-top">
          <strong title={rec.name}>{rec.name || '未命名'}</strong>
          {onRemove && (
            <button
              type="button"
              className="icon-btn watch-remove"
              aria-label="移除这条记录"
              onClick={(e) => {
                e.stopPropagation();
                onRemove();
              }}
            >
              <Icon name="x" size={13} />
            </button>
          )}
        </div>
        <div className="watch-sub">
          {rec.epName || '第 1 集'}
          {rec.siteName ? ` · ${rec.siteName}` : ''} · {timeAgo(rec.updatedAt)}
        </div>
        <div className="watch-progress">
          <i style={{ width: `${pct * 100}%` }} />
        </div>
        <div className="watch-foot">
          <span className="mono">{formatTime(pos)}</span>
          <span>{dur > 0 ? `/ ${formatTime(dur)}` : '尚未开始'}</span>
          <span className={cls('watch-cta', hover && 'is-hot')}>继续观看 <Icon name="arrowRight" size={13} /></span>
        </div>
      </div>
    </div>
  );
}

function SectionRow({ section, onRetry }) {
  const rowRef = useRef(null);
  const scrollBy = (dir) => {
    const el = rowRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.round(el.clientWidth * 0.82), behavior: 'smooth' });
  };
  if (section.error && !section.items?.length) {
    return (
      <section className="home-section">
        <div className="section-head">
          <div className="section-title">
            <h2>{section.title}</h2>
            <span className="section-origin">{section.siteName || '内容位'}</span>
          </div>
        </div>
        <div className="section-error">
          <Icon name="alert" size={16} />
          <span>{errorText(new Error(section.error))}</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onRetry}>
            <Icon name="refresh" size={14} /> 重试
          </button>
        </div>
      </section>
    );
  }
  return (
    <section className="home-section">
      <div className="section-head">
        <div className="section-title">
          <h2>{section.title}</h2>
          <span className="section-origin">{section.origin === 'default' ? '默认内容位' : `内容位 · ${section.siteName || ''}`}</span>
        </div>
        <div className="section-tools">
          <span className="section-count">{section.items?.length || 0} 部</span>
          <button type="button" className="icon-btn" aria-label="向左滚动" onClick={() => scrollBy(-1)}>
            <Icon name="chevronLeft" size={17} />
          </button>
          <button type="button" className="icon-btn" aria-label="向右滚动" onClick={() => scrollBy(1)}>
            <Icon name="chevronRight" size={17} />
          </button>
        </div>
      </div>
      {section.note ? (
        <div className="section-note" title={section.note}>
          <Icon name={section.stale ? 'clock' : 'refresh'} size={12} />
          <span>{section.note}</span>
        </div>
      ) : null}
      <div className="home-row" ref={rowRef}>
        {(section.items || []).map((it) => (
          <PosterCard key={`${it.siteKey}::${it.vod_id}`} vod={it} />
        ))}
      </div>
    </section>
  );
}

function SectionSkeleton() {
  return (
    <section className="home-section">
      <div className="section-head">
        <div className="sk sk-line" style={{ width: 180, height: 22 }} />
      </div>
      <div className="home-row">
        {Array.from({ length: 9 }, (_, i) => (
          <SkeletonCard key={i} />
        ))}
      </div>
    </section>
  );
}

export default function Home() {
  const settings = useApp((s) => s.settings) || {};
  const setHomeCache = useApp((s) => s.setHomeCache);
  const homeCache = useApp((s) => s.homeCache);
  const toast = useApp((s) => s.toast);
  const bumpLibrary = useApp((s) => s.bumpLibrary);
  const [sections, setSections] = useState(() => homeCache?.sections || null);
  const [loading, setLoading] = useState(!homeCache);
  const [refreshing, setRefreshing] = useState(false);
  const [lib, setLib] = useState({ favorites: [], history: [] });
  const [libLoading, setLibLoading] = useState(true);

  const loadHome = useCallback(
    async (force) => {
      if (force) setRefreshing(true);
      else if (!sections) setLoading(true);
      try {
        const res = await api.home.sections(Boolean(force));
        const list = Array.isArray(res) ? res : [];
        setSections(list);
        setHomeCache(list);
        if (force) toast('片单已刷新', 'success');
      } catch (err) {
        toast('刷新片单失败：' + errorText(err), 'error');
        if (!sections) setSections([]);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [toast]
  );

  const loadLib = useCallback(async () => {
    try {
      const res = await api.library.get();
      setLib({ favorites: res.favorites || [], history: res.history || [] });
    } catch {
      /* ignore */
    } finally {
      setLibLoading(false);
    }
  }, []);

  useEffect(() => {
    const fresh = homeCache && Date.now() - homeCache.at < 5 * 60 * 1000;
    if (!fresh) loadHome(false);
    else setSections(homeCache.sections);
    loadLib();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const history = lib.history || [];
  const resume = history[0]?.items?.[0];
  const resumePct = resume && resume.duration > 0 ? Math.min(1, (resume.position || 0) / resume.duration) : 0;
  const totalSections = (sections || []).reduce((n, s) => n + (s.items?.length || 0), 0);

  return (
    <div className="page page-home">
      {IS_MOBILE ? (
        <section className="m-home" aria-label="放映厅">
          <div className="m-home-top">
            <div className="m-home-hi">
              <span className="m-home-date">
                <Icon name="film" size={12} /> {todayLabel().split('·')[0].trim()}
              </span>
              <h1>
                {greeting()}，<br />
                今晚放一部<span className="hero-hl">好片</span>。
              </h1>
            </div>
            <img className="m-home-mascot" src="./assets/img/feilin-hero.png" alt="" draggable={false} />
          </div>

          {resume ? (
            <button type="button" className="m-resume" onClick={() => navigate(watchHref(resume))}>
              <div className="m-resume-poster">
                <Poster vod={{ vod_pic: resume.pic, vod_name: resume.name, name: resume.name }} size="mini" eager />
              </div>
              <div className="m-resume-info">
                <span className="m-resume-kicker">
                  <Icon name="play" size={10} /> 继续观看
                </span>
                <strong>{resume.name || '未命名'}</strong>
                <em>
                  {resume.epName || '第 1 集'}
                  {resume.siteName ? ` · ${resume.siteName}` : ''}
                </em>
                <div className="m-resume-progress">
                  <i style={{ width: `${resumePct * 100}%` }} />
                </div>
                <div className="m-resume-foot">
                  <span className="mono">{formatTime(resume.position || 0)}</span>
                  <span>{resume.duration > 0 ? `/ ${formatTime(resume.duration)}` : '尚未开始'}</span>
                  <span className="m-resume-go">
                    继续 <Icon name="arrowRight" size={12} />
                  </span>
                </div>
              </div>
            </button>
          ) : (
            <button type="button" className="m-hero-cta" onClick={() => navigate('/search')}>
              <span className="m-hero-cta-ico">
                <Icon name="search" size={19} />
              </span>
              <span className="m-hero-cta-copy">
                <strong>找一部想看的</strong>
                <em>一次输入，聚合搜索全部片源</em>
              </span>
              <Icon name="arrowRight" size={17} />
            </button>
          )}

          <div className="m-quick-row">
            <button type="button" onClick={() => navigate('/search')}>
              <Icon name="search" size={15} /> 搜索
            </button>
            <button type="button" onClick={() => navigate('/browse')}>
              <Icon name="compass" size={15} /> 分类
            </button>
            <button type="button" onClick={() => navigate('/live')}>
              <Icon name="tv" size={15} /> 直播
            </button>
            <button type="button" onClick={() => loadHome(true)} disabled={refreshing}>
              <Icon name="refresh" size={15} className={refreshing ? 'spin' : ''} /> {refreshing ? '刷新中' : '换新片'}
            </button>
          </div>

          <div className="m-home-stats">
            <span><strong>{history.length}</strong> 部在看</span>
            <i />
            <span><strong>{lib.favorites.length}</strong> 部收藏</span>
            <i />
            <span><strong>{totalSections}</strong> 部新片</span>
            <i />
            <span>菲林{settings.mascotOn === false ? '休假中' : '值守中'}</span>
          </div>
        </section>
      ) : (
        <section className="home-hero">
        <div className="hero-beam" aria-hidden="true" />
        <div className="hero-copy">
          <div className="hero-date">
            <Icon name="film" size={14} /> {todayLabel()}
          </div>
          <h1 className="hero-title">
            {greeting()}，<br />
            今晚放一部<span className="hero-hl">好片</span>。
          </h1>
          <p className="hero-lede">
            {loading
              ? '放映员菲林正在整理今晚的胶片…'
              : totalSections > 0
                ? `放映员菲林已把 ${totalSections} 部新片排上片单${history.length ? `，还有 ${history.length} 部没看完` : '，挑一部开灯放映吧'}。`
                : '片单还空着，去搜索或分类片库找点想看的，菲林随时开映。'}
          </p>
          <div className="hero-actions">
            {resume ? (
              <button type="button" className="btn btn-primary btn-lg" onClick={() => navigate(watchHref(resume))}>
                <Icon name="play" size={17} />
                <span className="btn-ellipsis">继续观看 · {resume.name}</span>
              </button>
            ) : (
              <button type="button" className="btn btn-primary btn-lg" onClick={() => navigate('/search')}>
                <Icon name="search" size={17} /> 找一部想看的
              </button>
            )}
            <button type="button" className="btn btn-soft btn-lg" onClick={() => navigate('/search')}>
              <Icon name="search" size={16} /> 搜索影片
            </button>
            <button type="button" className="btn btn-soft btn-lg" onClick={() => navigate('/browse')}>
              <Icon name="compass" size={16} /> 分类片库
            </button>
            <button type="button" className="btn btn-ghost btn-lg" onClick={() => loadHome(true)} disabled={refreshing}>
              <Icon name="refresh" size={16} className={refreshing ? 'spin' : ''} /> {refreshing ? '刷新中' : '刷新片单'}
            </button>
          </div>
          <div className="hero-stats">
            <div><strong>{history.length}</strong><span>部在看</span></div>
            <div><strong>{lib.favorites.length}</strong><span>部收藏</span></div>
            <div><strong>{totalSections}</strong><span>部新片</span></div>
            <div><strong>{settings.mascotOn === false ? '休' : '在'}</strong><span>菲林值守</span></div>
          </div>
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="hero-frame">
            <img src="./assets/img/feilin-scene.jpg" alt="" draggable={false} />
          </div>
          <div className="hero-strip" />
          <div className="hero-tag">FEILIN · 原创放映员</div>
        </div>
      </section>
      )}

      {sections && sections.length > 0 && <AiRecommend sections={sections} lib={lib} />}

      {history.length > 0 && (
        <section className="home-continue">
          <div className="section-head">
            <div className="section-title">
              <h2>继续观看</h2>
              <span className="section-origin">接着上次的进度往下看</span>
            </div>
            <button type="button" className="link-btn" onClick={() => navigate('/library?tab=history')}>
              全部记录 <Icon name="arrowRight" size={14} />
            </button>
          </div>
          <div className="watch-grid">
            {history.slice(0, 4).map((g) => {
              const rec = g.items[0];
              return (
                <WatchCard
                  key={g.key}
                  rec={rec}
                  onRemove={async () => {
                    await api.library.removeHistory(g.key);
                    bumpLibrary();
                    loadLib();
                    toast('已从观看记录移除');
                  }}
                />
              );
            })}
          </div>
        </section>
      )}

      {loading && !sections ? (
        <>
          <SectionSkeleton />
          <SectionSkeleton />
        </>
      ) : sections && sections.length > 0 ? (
        sections.map((sec) => <SectionRow key={sec.key} section={sec} onRetry={() => loadHome(true)} />)
      ) : (
        <EmptyState
          title="片单暂时是空的"
          text="可能是片源还没同步，或者配置源里没有写首页内容位。去设置里同步一下，或直接搜索想看的片名。"
          art="hero"
          actions={
            <>
              <button type="button" className="btn btn-primary" onClick={() => loadHome(true)}>
                <Icon name="refresh" size={15} /> 重新拉取片单
              </button>
              <button type="button" className="btn btn-soft" onClick={() => navigate('/settings?tab=sources')}>
                <Icon name="database" size={15} /> 检查配置源
              </button>
            </>
          }
        />
      )}

      <footer className="home-foot">
        <span>菲林放映室 · Feilin Picture House</span>
        <span className="home-foot-dot">·</span>
        <span>所有影片数据来自你配置的第三方采集源，本应用不存储任何片源。</span>
      </footer>
    </div>
  );
}