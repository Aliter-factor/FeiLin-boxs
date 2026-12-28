import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, errorText } from '../api';
import { Icon } from '../icons';
import { useApp } from '../store';
import { navigate, smartBack, useRoute } from '../router';
import { IS_MOBILE } from '../mobile';
import { bucketOfTypeName, cls, formatTime, normalizeTitle, plainText, scoreOf } from '../format';
import { EmptyState, ErrorState, Poster, Spinner } from '../components/ui';

function watchHref({ siteKey, vodId, name, pic, lineIndex, epIndex }) {
  const q = new URLSearchParams({ line: String(lineIndex), ep: String(epIndex), name: name || '', pic: pic || '' });
  return `/watch/${encodeURIComponent(siteKey)}/${encodeURIComponent(String(vodId))}?${q.toString()}`;
}

export default function Detail() {
  const route = useRoute();
  const siteKey = route.segments[1] || '';
  const vodId = route.segments[2] || '';
  const toast = useApp((s) => s.toast);
  const bumpLibrary = useApp((s) => s.bumpLibrary);
  const libraryVersion = useApp((s) => s.libraryVersion);

  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [lineIndex, setLineIndex] = useState(0);
  const [expandIntro, setExpandIntro] = useState(false);
  const [fav, setFav] = useState(false);
  const [record, setRecord] = useState(null);
  const [chunk, setChunk] = useState(0);
  const [epQuery, setEpQuery] = useState('');
  const [alts, setAlts] = useState(null);
  const [altsLoading, setAltsLoading] = useState(false);
  const [altsOpen, setAltsOpen] = useState(false);
  const [altsError, setAltsError] = useState('');
  const epGridRef = useRef(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    setDetail(null);
    try {
      const d = await api.detail.get(siteKey, vodId);
      setDetail(d);
      const lines = d.lines || [];
      // pick line from saved history if present
      let li = 0;
      try {
        const lib = await api.library.get();
        const rec = (lib.history || []).map((g) => g.items[0]).find((h) => h.siteKey === siteKey && String(h.vodId) === String(vodId));
        if (rec) {
          setRecord(rec);
          if (Number.isInteger(rec.lineIndex) && lines[rec.lineIndex]?.episodes?.length) li = rec.lineIndex;
        } else {
          setRecord(null);
        }
        setFav((lib.favorites || []).some((f) => f.siteKey === siteKey && String(f.vodId) === String(vodId)));
      } catch {
        /* ignore */
      }
      // prefer a line that has episodes
      if (!lines[li]?.episodes?.length) li = Math.max(0, lines.findIndex((l) => l.episodes?.length));
      setLineIndex(li);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [siteKey, vodId]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    setExpandIntro(false);
    setChunk(0);
    setEpQuery('');
    setAlts(null);
    setAltsOpen(false);
  }, [siteKey, vodId]);

  useEffect(() => {
    // refresh record/fav when library changes
    if (!detail) return;
    let alive = true;
    api.library
      .get()
      .then((lib) => {
        if (!alive) return;
        const rec = (lib.history || []).map((g) => g.items[0]).find((h) => h.siteKey === siteKey && String(h.vodId) === String(vodId));
        setRecord(rec || null);
        setFav((lib.favorites || []).some((f) => f.siteKey === siteKey && String(f.vodId) === String(vodId)));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [libraryVersion, detail, siteKey, vodId]);

  const lines = detail?.lines || [];
  const currentLine = lines[lineIndex] || lines[0];
  const episodes = currentLine?.episodes || [];

  const resume = useMemo(() => {
    if (!record) return null;
    if (record.lineIndex === lineIndex && episodes[record.epIndex]) return record;
    return null;
  }, [record, lineIndex, episodes]);

  const filteredEps = useMemo(() => {
    const kw = epQuery.trim().toLowerCase();
    if (!kw) return episodes.map((ep, i) => ({ ...ep, i }));
    return episodes.map((ep, i) => ({ ...ep, i })).filter((ep) => ep.name.toLowerCase().includes(kw) || String(ep.i + 1) === kw);
  }, [episodes, epQuery]);

  const CHUNK = 50;
  const chunks = Math.ceil(filteredEps.length / CHUNK);
  const visibleEps = epQuery.trim() ? filteredEps : filteredEps.slice(chunk * CHUNK, chunk * CHUNK + CHUNK);

  const goWatch = (epIdx, li = lineIndex) => {
    const ep = lines[li]?.episodes?.[epIdx];
    if (!ep) {
      toast('这个线路没有可播放的剧集', 'error');
      return;
    }
    navigate(
      watchHref({
        siteKey,
        vodId,
        name: detail.vod_name,
        pic: detail.vod_pic,
        lineIndex: li,
        epIndex: epIdx,
      })
    );
  };

  const primaryPlay = () => {
    if (resume) goWatch(resume.epIndex, resume.lineIndex);
    else goWatch(0);
  };

  const toggleFav = async () => {
    try {
      const res = await api.library.toggleFavorite({
        siteKey,
        siteName: detail.siteName,
        vodId,
        name: detail.vod_name,
        pic: detail.vod_pic,
        year: detail.vod_year,
        remarks: detail.vod_remarks,
      });
      setFav(Boolean(res?.favorited));
      bumpLibrary();
      toast(res?.favorited ? `已把《${detail.vod_name}》放进片库` : '已取消收藏', 'success');
    } catch (err) {
      toast('收藏失败：' + errorText(err), 'error');
    }
  };

  const findAlts = async () => {
    setAltsOpen(true);
    if (alts || altsLoading || !detail) return;
    setAltsLoading(true);
    setAltsError('');
    try {
      const res = await api.search.run(detail.vod_name, { limitPerSite: 12 });
      const target = normalizeTitle(detail.vod_name);
      const found = [];
      for (const r of res?.results || []) {
        if (!r.ok) continue;
        for (const vod of r.list || []) {
          if (normalizeTitle(vod.vod_name) !== target) continue;
          if (found.some((f) => f.siteKey === r.siteKey)) continue;
          found.push({ siteKey: r.siteKey, siteName: r.siteName, vodId: vod.vod_id, remarks: vod.vod_remarks, pic: vod.vod_pic, year: vod.vod_year });
        }
      }
      setAlts(found);
      try {
        sessionStorage.setItem(
          `feilin:alts:${siteKey}::${vodId}`,
          JSON.stringify({ name: detail.vod_name, sources: found.map((f) => ({ siteKey: f.siteKey, siteName: f.siteName, vodId: f.vodId, remarks: f.remarks })) })
        );
      } catch {
        /* ignore */
      }
    } catch (err) {
      setAltsError(errorText(err));
    } finally {
      setAltsLoading(false);
    }
  };

  // pull alternate sources cached by Search page
  useEffect(() => {
    if (!detail) return;
    try {
      const raw = sessionStorage.getItem(`feilin:alts:${siteKey}::${vodId}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.sources?.length) setAlts(parsed.sources);
      }
    } catch {
      /* ignore */
    }
  }, [detail, siteKey, vodId]);

  if (loading) {
    return (
      <div className="page page-detail">
        <div className="detail-hero is-loading">
          <div className="sk detail-poster-sk" />
          <div className="detail-info">
            <div className="sk sk-line" style={{ width: '46%', height: 38 }} />
            <div className="sk sk-line" style={{ width: '32%' }} />
            <div className="sk sk-line" style={{ width: '92%' }} />
            <div className="sk sk-line" style={{ width: '86%' }} />
            <div className="sk sk-line" style={{ width: '64%' }} />
          </div>
        </div>
        <SkeletonEpisodes />
      </div>
    );
  }

  if (error || !detail) {
    return (
      <div className="page page-detail">
        <ErrorState title="影片详情没能取回来" message={error || '未知错误'} onRetry={load} />
        <div className="detail-error-actions">
          <button type="button" className="btn btn-soft" onClick={() => smartBack()}>
            <Icon name="arrowLeft" size={15} /> 返回上一页
          </button>
        </div>
      </div>
    );
  }

  const bucket = bucketOfTypeName(detail.type_name);
  const hour = Math.floor((resume?.position || 0) / 3600);

  return (
    <div className="page page-detail">
      <div className="detail-backdrop" aria-hidden="true">
        {detail.vod_pic && <img src={detail.vod_pic} alt="" referrerPolicy="no-referrer" />}
        <div className="detail-backdrop-fade" />
      </div>

      <div className="detail-topbar">
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => smartBack()}>
          <Icon name="arrowLeft" size={15} /> 返回
        </button>
      </div>

      <div className="detail-hero">
        <div className="detail-poster">
          <Poster vod={detail} />
          {scoreOf(detail) > 0 && (
            <span className="detail-score">
              <strong>{scoreOf(detail).toFixed(1)}</strong>
              <em>评分</em>
            </span>
          )}
        </div>
        <div className="detail-info">
          <h1 className="detail-title">{detail.vod_name}</h1>
          <div className="detail-badges">
            {detail.vod_year && <span className="badge badge-year">{detail.vod_year}</span>}
            {detail.vod_area && <span className="badge">{detail.vod_area}</span>}
            {detail.type_name && <span className="badge badge-amber">{detail.type_name}</span>}
            {detail.vod_remarks && <span className="badge">{detail.vod_remarks}</span>}
            <span className="badge badge-src">
              <Icon name="database" size={12} /> {detail.siteName}
            </span>
          </div>
          {(detail.vod_director || detail.vod_actor) && (
            <dl className="detail-people">
              {detail.vod_director && (
                <div>
                  <dt>导演</dt>
                  <dd>{detail.vod_director}</dd>
                </div>
              )}
              {detail.vod_actor && (
                <div>
                  <dt>主演</dt>
                  <dd className={cls(!expandIntro && 'clamp-2')}>{detail.vod_actor}</dd>
                </div>
              )}
            </dl>
          )}
          <div className="detail-intro">
            <p className={cls(!expandIntro && 'clamp-3')}>{plainText(detail.vod_content) || '这个片源没有提供剧情简介。'}</p>
            {plainText(detail.vod_content).length > 90 && (
              <button type="button" className="link-btn" onClick={() => setExpandIntro((v) => !v)}>
                {expandIntro ? '收起简介' : '展开全部简介'} <Icon name={expandIntro ? 'chevronUp' : 'chevronDown'} size={14} />
              </button>
            )}
          </div>
          <div className="detail-actions">
            <button type="button" className="btn btn-primary btn-lg" onClick={primaryPlay} disabled={!lines.length}>
              <Icon name="play" size={17} /> {resume ? '从头播放本集' : '立即播放'}
            </button>
            {resume && (
              <button type="button" className="btn btn-amber-ghost btn-lg" onClick={() => goWatch(resume.epIndex, resume.lineIndex)}>
                <Icon name="clock" size={16} />
                继续观看 · {resume.epName} {formatTime(resume.position)}
              </button>
            )}
            <button type="button" className={cls('btn btn-lg', fav ? 'btn-fav is-on' : 'btn-soft')} onClick={toggleFav}>
              <Icon name={fav ? 'heartFill' : 'heart'} size={16} /> {fav ? '已收藏' : '收藏'}
            </button>
            <button type="button" className="btn btn-soft btn-lg" onClick={findAlts}>
              <Icon name="link" size={16} /> 换源
            </button>
            {detail.vod_pic && (
              <button
                type="button"
                className="btn btn-ghost btn-lg"
                title="复制海报地址"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(detail.vod_pic);
                    toast('海报地址已复制', 'success');
                  } catch {
                    toast('复制失败，当前环境不允许访问剪贴板', 'error');
                  }
                }}
              >
                <Icon name="external" size={15} />
              </button>
            )}
          </div>
          {record && !resume && (
            <p className="detail-resume-hint">
              <Icon name="info" size={14} /> 你在「{record.siteName}」看过 {record.epName}（看到 {formatTime(record.position)}），它在这条线路里，切到对应线路即可继续。
            </p>
          )}
        </div>
      </div>

      {altsOpen && (
        <section className="detail-alts">
          <div className="alts-head">
            <h3><Icon name="link" size={16} /> 换源播放</h3>
            <button type="button" className="icon-btn" aria-label="关闭换源面板" onClick={() => setAltsOpen(false)}>
              <Icon name="x" size={15} />
            </button>
          </div>
          {altsLoading && (
            <div className="alts-loading">
              <Spinner size={16} /> 正在其他片源里找《{detail.vod_name}》…
            </div>
          )}
          {altsError && <div className="alts-error">搜索其他片源失败：{altsError}</div>}
          {!altsLoading && !altsError && alts && (
            <div className="alts-list">
              {alts.map((a) => {
                const current = a.siteKey === siteKey && String(a.vodId) === String(vodId);
                return (
                  <button
                    key={`${a.siteKey}::${a.vodId}`}
                    type="button"
                    className={cls('alt-item', current && 'is-current')}
                    disabled={current}
                    onClick={() => navigate(`/detail/${encodeURIComponent(a.siteKey)}/${encodeURIComponent(String(a.vodId))}`)}
                  >
                    <strong>{a.siteName}</strong>
                    <span>{current ? '当前片源' : a.remarks || '点击切换'}</span>
                  </button>
                );
              })}
              {!alts.some((a) => a.siteKey === siteKey) && (
                <span className="alt-item is-current">
                  <strong>{detail.siteName}</strong>
                  <span>当前片源</span>
                </span>
              )}
            </div>
          )}
        </section>
      )}

      <section className="detail-lines">
        <div className="lines-head">
          <div className="lines-title">
            <h2>选集放映</h2>
            <span className="lines-sub">
              共 {lines.length} 条线路 · 当前线路 {episodes.length} 集
              {currentLine?.name ? ` · ${currentLine.name}` : ''}
            </span>
          </div>
          {episodes.length > 12 && (
            <div className="ep-search">
              <Icon name="search" size={14} />
              <input
                value={epQuery}
                onChange={(e) => {
                  setEpQuery(e.target.value);
                  setChunk(0);
                }}
                placeholder="跳转到第几集 / 搜索集名"
                aria-label="搜索剧集"
              />
              {epQuery && (
                <button type="button" className="icon-btn" aria-label="清空剧集搜索" onClick={() => setEpQuery('')}>
                  <Icon name="x" size={13} />
                </button>
              )}
            </div>
          )}
        </div>

        {lines.length === 0 && (
          <EmptyState
            small
            title="这个片源没有解析出播放线路"
            text="可能是片源规则失效，或者这条影片暂时没有可播资源。点上面的「换源」在其他片源里找找同名影片。"
            art={null}
            actions={
              <button type="button" className="btn btn-primary" onClick={findAlts}>
                <Icon name="link" size={15} /> 换源试试
              </button>
            }
          />
        )}

        {lines.length > 0 && (
          <>
            <div className="line-tabs" role="tablist" aria-label="播放线路">
              {lines.map((l, i) => (
                <button
                  key={i}
                  type="button"
                  role="tab"
                  aria-selected={i === lineIndex}
                  className={cls('line-tab', i === lineIndex && 'is-active')}
                  onClick={() => {
                    setLineIndex(i);
                    setChunk(0);
                  }}
                >
                  <span className="line-tab-name">{l.name || `线路 ${i + 1}`}</span>
                  <em>{l.episodes?.length || 0} 集</em>
                  {record && record.lineIndex === i && <i className="line-dot" title="上次看到这里" />}
                </button>
              ))}
            </div>

            {chunks > 1 && !epQuery.trim() && (
              <div className="chunk-tabs">
                {Array.from({ length: chunks }, (_, c) => (
                  <button key={c} type="button" className={cls('fchip', chunk === c && 'is-active')} onClick={() => { setChunk(c); epGridRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }}>
                    第 {c * CHUNK + 1}–{Math.min(episodes.length, (c + 1) * CHUNK)} 集
                  </button>
                ))}
              </div>
            )}

            <div className="ep-grid" ref={epGridRef}>
              {visibleEps.map((ep) => {
                const isResume = resume && resume.epIndex === ep.i;
                const isWatched = record && record.lineIndex === lineIndex && ep.i <= record.epIndex;
                return (
                  <button
                    key={ep.i}
                    type="button"
                    className={cls('ep-btn', isResume && 'is-resume', isWatched && 'is-watched')}
                    onClick={() => goWatch(ep.i)}
                    title={ep.name}
                  >
                    <span>{ep.name}</span>
                    {isResume && <em>看到这</em>}
                    {isWatched && !isResume && <i className="ep-check"><Icon name="check" size={11} stroke={2.4} /></i>}
                  </button>
                );
              })}
              {visibleEps.length === 0 && <div className="ep-none">没有匹配「{epQuery}」的剧集</div>}
            </div>
            <p className="lines-foot">
              <Icon name="info" size={13} /> 点选剧集会直接进入放映，播放进度会自动记入片库；线路之间的片源不同，某条卡顿时可切换其他线路。
            </p>
          </>
        )}
      </section>

      <section className="detail-explore">
        <button type="button" className="btn btn-soft" onClick={() => navigate(`/browse?bucket=${encodeURIComponent(bucket)}`)}>
          <Icon name="compass" size={15} /> 更多「{bucket}」在分类片库
        </button>
        <button type="button" className="btn btn-soft" onClick={() => navigate(`/search?q=${encodeURIComponent(detail.vod_name)}`)}>
          <Icon name="search" size={15} /> 在全部片源里搜索「{detail.vod_name}」
        </button>
      </section>

      {IS_MOBILE && (
        <div className="m-detail-bar">
          <button type="button" className="m-detail-play" onClick={primaryPlay} disabled={!lines.length}>
            <Icon name="play" size={17} /> {resume ? '从头播放' : '立即播放'}
          </button>
          {resume && (
            <button type="button" className="m-detail-continue" onClick={() => goWatch(resume.epIndex, resume.lineIndex)}>
              <Icon name="clock" size={15} /> 继续 {formatTime(resume.position)}
            </button>
          )}
          <button type="button" className={cls('m-detail-ico', fav && 'is-on')} onClick={toggleFav} aria-label={fav ? '取消收藏' : '收藏'}>
            <Icon name={fav ? 'heartFill' : 'heart'} size={18} />
          </button>
          <button type="button" className="m-detail-ico" onClick={findAlts} aria-label="换源">
            <Icon name="link" size={18} />
          </button>
        </div>
      )}
    </div>
  );
}

function SkeletonEpisodes() {
  return (
    <section className="detail-lines">
      <div className="lines-head">
        <div className="sk sk-line" style={{ width: 140, height: 24 }} />
      </div>
      <div className="line-tabs">
        {Array.from({ length: 3 }, (_, i) => (
          <div key={i} className="sk" style={{ width: 120, height: 38, borderRadius: 12 }} />
        ))}
      </div>
      <div className="ep-grid">
        {Array.from({ length: 16 }, (_, i) => (
          <div key={i} className="sk" style={{ width: 88, height: 40, borderRadius: 10 }} />
        ))}
      </div>
    </section>
  );
}