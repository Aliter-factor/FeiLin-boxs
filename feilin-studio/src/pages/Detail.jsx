import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, errorText } from '../api';
import { Icon } from '../icons';
import { useApp } from '../store';
import { navigate, smartBack, useRoute } from '../router';
import { IS_MOBILE } from '../mobile';
import { bucketOfTypeName, cls, formatTime, normalizeTitle, plainText, scoreOf } from '../format';
import { EmptyState, ErrorState, Poster, Spinner } from '../components/ui';
import { listOfflineItems } from '../offline';
import { cancelAllDownloadTasks, enqueueEpisodeDownloads, useDownloads } from '../downloads';
import { invalidateMergedDetail, loadMergedDetail, storeSourceGroup } from '../multisource';
import { pickBestLine, probeLineCandidates, qualityLabel } from '../lineQuality';
import { findHistoryRecord, mapRecordToLines } from '../resume';

function watchHref({ siteKey, vodId, name, pic, lineIndex, epIndex, auto }) {
  const q = new URLSearchParams({ line: String(lineIndex), ep: String(epIndex), name: name || '', pic: pic || '' });
  if (auto) q.set('auto', '1');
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
  const [dlOpen, setDlOpen] = useState(false);
  const [dlSel, setDlSel] = useState(() => new Set());
  const [offlineItems, setOfflineItems] = useState([]);
  const [lineHealth, setLineHealth] = useState([]);
  const [qualityProbing, setQualityProbing] = useState(false);
  const userPickedLineRef = useRef(false);
  const qualityRunRef = useRef(0);
  const epGridRef = useRef(null);
  const { tasks: dlTasks } = useDownloads();

  const loadOfflineItems = useCallback(async () => {
    try {
      const items = await listOfflineItems();
      setOfflineItems(items || []);
    } catch {
      setOfflineItems([]);
    }
  }, []);

  useEffect(() => {
    void loadOfflineItems();
    const onOffline = () => void loadOfflineItems();
    window.addEventListener('feilin:offline', onOffline);
    return () => window.removeEventListener('feilin:offline', onOffline);
  }, [loadOfflineItems]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    setDetail(null);
    try {
      const d = await loadMergedDetail(siteKey, vodId);
      setDetail(d);
      if (Array.isArray(d.sources) && d.sources.length > 1) setAlts(d.sources);
      const lines = d.lines || [];
      // pick line from saved history if present
      let li = 0;
      let recRaw = null;
      try {
        const lib = await api.library.get();
        recRaw = findHistoryRecord(lib, { siteKey, vodId, title: d.vod_name });
        if (recRaw) {
          setRecord(recRaw);
          const mapped = mapRecordToLines(recRaw, lines, 0);
          if (mapped && lines[mapped.lineIndex]?.episodes?.length) li = mapped.lineIndex;
          else if (Number.isInteger(recRaw.lineIndex) && lines[recRaw.lineIndex]?.episodes?.length) li = recRaw.lineIndex;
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
    setDlOpen(false);
    setDlSel(new Set());
    setLineHealth([]);
    setQualityProbing(false);
    userPickedLineRef.current = false;
    qualityRunRef.current += 1;
  }, [siteKey, vodId]);

  useEffect(() => {
    setDlSel(new Set());
  }, [lineIndex]);

  useEffect(() => {
    // refresh record/fav when library changes
    if (!detail) return;
    let alive = true;
    api.library
      .get()
      .then((lib) => {
        if (!alive) return;
        const rec = findHistoryRecord(lib, { siteKey, vodId, title: detail.vod_name });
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

  // ---------------- 下载（全局队列） ----------------
  const isDlActiveStatus = (st) => st === 'queued' || st === 'resolving' || st === 'downloading';
  const vodTasks = dlTasks.filter((t) => t.siteKey === siteKey && String(t.vodId) === String(vodId));
  const lineTasks = vodTasks.filter((t) => Number(t.lineIndex) === Number(lineIndex));
  const lineTaskByEp = new Map(lineTasks.map((t) => [Number(t.episodeIndex), t]));
  const offlineEpSet = new Set(
    offlineItems
      .filter(
        (it) =>
          it.sourceKey === siteKey &&
          String(it.detailId || '') === String(vodId) &&
          (it.lineIndex === undefined || it.lineIndex === null || Number(it.lineIndex) === Number(lineIndex))
      )
      .map((it) => Number(it.episodeIndex))
      .filter((n) => !Number.isNaN(n))
  );
  const activeLineTasks = lineTasks.filter((t) => isDlActiveStatus(t.status));
  const activeVodTasks = vodTasks.filter((t) => isDlActiveStatus(t.status));
  const errorVodTasks = vodTasks.filter((t) => t.status === 'error');
  const dlOverall = activeVodTasks.length
    ? Math.round((activeVodTasks.reduce((sum, t) => sum + (t.status === 'downloading' ? Number(t.percent) || 0 : 0), 0) / activeVodTasks.length) * 100)
    : 0;
  const dlCurrentTask =
    activeVodTasks.find((t) => t.status === 'downloading' || t.status === 'resolving') || activeVodTasks[0] || null;
  const downloadedCount = new Set([...offlineEpSet, ...lineTasks.filter((t) => t.status === 'done').map((t) => Number(t.episodeIndex))]).size;

  const toggleDlSel = (i) => {
    setDlSel((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });
  };

  const selectAllUndownloaded = () => {
    const next = new Set();
    episodes.forEach((ep, i) => {
      const task = lineTaskByEp.get(i);
      if (offlineEpSet.has(i) || task?.status === 'done' || isDlActiveStatus(task?.status)) return;
      next.add(i);
    });
    setDlSel(next);
  };

  const startBatchDownload = () => {
    const picked = [...dlSel]
      .sort((a, b) => a - b)
      .map((i) => episodes[i] && { index: i, name: episodes[i].name, url: episodes[i].url })
      .filter((ep) => ep && ep.url);
    if (!picked.length) {
      toast('先选几集要下载的剧集', 'info');
      return;
    }
    const res = enqueueEpisodeDownloads(
      {
        siteKey,
        siteName: detail.siteName,
        vodId,
        title: detail.vod_name,
        poster: detail.vod_pic,
        lineIndex,
        lineName: currentLine?.name || '',
      },
      picked
    );
    setDlSel(new Set());
    if (res.added > 0) toast(`已加入下载队列：${res.added} 集${res.skipped ? `，跳过 ${res.skipped} 集` : ''}`, 'success');
    else toast('所选剧集已在下载或已下载完成', 'info');
  };

  const stopAllDownloads = () => {
    const n = cancelAllDownloadTasks();
    toast(n ? `已取消 ${n} 个下载任务` : '当前没有进行中的下载', 'info');
  };

  const resume = useMemo(() => {
    if (!record) return null;
    const mapped = mapRecordToLines(record, lines, lineIndex);
    if (!mapped || mapped.lineIndex !== lineIndex || !episodes[mapped.epIndex]) return null;
    return mapped;
  }, [record, lines, lineIndex, episodes]);

  const bestLine = useMemo(() => pickBestLine(lineHealth), [lineHealth]);

  // 自动探测各线路当前集的流畅度，优先选中测速最快且可播的线路
  useEffect(() => {
    if (!detail || loading) return;
    const list = detail.lines || [];
    if (list.length < 2) {
      setLineHealth([]);
      setQualityProbing(false);
      return;
    }
    const run = ++qualityRunRef.current;
    const targetLineIndex = lineIndex < list.length ? lineIndex : 0;
    const targetLine = list[targetLineIndex];
    const mappedResume = mapRecordToLines(record, list, targetLineIndex);
    const targetEpIndex =
      mappedResume && mappedResume.lineIndex === targetLineIndex && targetLine?.episodes?.[mappedResume.epIndex]
        ? mappedResume.epIndex
        : 0;
    const targetEp = targetLine?.episodes?.[targetEpIndex];
    if (!targetEp) {
      setLineHealth([]);
      setQualityProbing(false);
      return;
    }
    let alive = true;
    setQualityProbing(true);
    const scope = `${siteKey}::${vodId}::${normalizeTitle(detail.vod_name) || detail.vod_name}`;
    probeLineCandidates(list, targetEp, targetEpIndex, {
      cacheScope: scope,
      resolveTimeout: 4500,
      probeTimeout: 3.5,
    })
      .then((res) => {
        if (!alive || qualityRunRef.current !== run) return;
        setLineHealth(res);
        setQualityProbing(false);
        const best = pickBestLine(res);
        if (best && best.epIndex >= 0 && !userPickedLineRef.current) {
          setLineIndex((cur) => (best.index !== cur && list[best.index]?.episodes?.length ? best.index : cur));
        }
      })
      .catch(() => {
        if (alive && qualityRunRef.current === run) setQualityProbing(false);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail, loading, siteKey, vodId]);

  const filteredEps = useMemo(() => {
    const kw = epQuery.trim().toLowerCase();
    if (!kw) return episodes.map((ep, i) => ({ ...ep, i }));
    return episodes.map((ep, i) => ({ ...ep, i })).filter((ep) => ep.name.toLowerCase().includes(kw) || String(ep.i + 1) === kw);
  }, [episodes, epQuery]);

  const CHUNK = 50;
  const chunks = Math.ceil(filteredEps.length / CHUNK);
  const visibleEps = epQuery.trim() ? filteredEps : filteredEps.slice(chunk * CHUNK, chunk * CHUNK + CHUNK);

  const goWatch = (epIdx, li = lineIndex, auto = false) => {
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
        auto: auto && !userPickedLineRef.current,
      })
    );
  };

  const primaryPlay = () => {
    if (resume) goWatch(resume.epIndex, resume.lineIndex, true);
    else goWatch(0, lineIndex, true);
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
      if (found.length > 1) {
        // 写到每个片源键下，随后切到任意片源都能直接合并全部线路
        storeSourceGroup(found, detail.vod_name);
        invalidateMergedDetail(siteKey, vodId);
        try {
          const merged = await loadMergedDetail(siteKey, vodId);
          if (merged?.lines?.length) setDetail(merged);
        } catch {
          /* ignore */
        }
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
              <button type="button" className="btn btn-amber-ghost btn-lg" onClick={() => goWatch(resume.epIndex, resume.lineIndex, true)}>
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
            <button
              type="button"
              className={cls('btn btn-soft btn-lg', dlOpen && 'is-active')}
              onClick={() => setDlOpen((v) => !v)}
              disabled={!episodes.length}
              title="选择剧集下载，离线也能看"
            >
              <Icon name="download" size={16} /> 下载选集
              {activeVodTasks.length > 0 && <em className="dl-btn-badge">{activeVodTasks.length}</em>}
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
              <Icon name="info" size={14} /> 你在「{record.siteName}」看过 {record.epName}（看到 {formatTime(record.position)}），当前线路暂未找到这一集，可以先选集或换个片源继续。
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
              {qualityProbing ? ' · 正在检测最流畅线路…' : bestLine ? ` · 已优先选择 ${lines[bestLine.index]?.name || '最流畅线路'}` : ''}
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
              {lines.map((l, i) => {
                const q = lineHealth[i];
                const ql = q ? qualityLabel(q) : null;
                const isBest = bestLine && bestLine.index === i && lines.length > 1;
                return (
                  <button
                    key={i}
                    type="button"
                    role="tab"
                    aria-selected={i === lineIndex}
                    className={cls('line-tab', i === lineIndex && 'is-active', isBest && 'is-best', q && !q.ok && 'is-fail')}
                    onClick={() => {
                      userPickedLineRef.current = true;
                      setLineIndex(i);
                      setChunk(0);
                    }}
                    title={q?.ok ? `首字节 ${Math.round(q.ms || 0)}ms${q.speed ? ` · ${(q.speed / 1024).toFixed(0)}KB/s` : ''}` : q?.error || ''}
                  >
                    <span className="line-tab-name">{l.name || `线路 ${i + 1}`}</span>
                    {isBest ? (
                      <span className="line-quality is-best">最流畅</span>
                    ) : ql ? (
                      <span className={cls('line-quality', `is-${ql.tone}`)}>{qualityProbing && !q ? '检测中' : ql.text}</span>
                    ) : qualityProbing ? (
                      <span className="line-quality is-probing">检测中</span>
                    ) : null}
                    <em>{l.episodes?.length || 0} 集</em>
                    {resume && resume.lineIndex === i && <i className="line-dot" title="上次看到这里" />}
                  </button>
                );
              })}
            </div>
            {lines.length > 1 && (
              <p className="line-quality-tip">
                {qualityProbing
                  ? '正在测速并优先选择最流畅的片源，检测完成后自动切到最快的线路。'
                  : bestLine
                    ? `已优先选择最流畅线路「${lines[bestLine.index]?.name || ''}」；播放卡顿时会自动换源，并按同一集、同一播放时间续播。`
                    : '线路测速暂未完成，可按需手动切换；播放卡顿时会自动尝试备用线路并保持播放进度。'}
              </p>
            )}

            {/* 本片下载进度（队列跨页面共享，离开详情页任务也会继续） */}
            {(activeVodTasks.length > 0 || errorVodTasks.length > 0) && (
              <div className="dl-progress-card" role="status" aria-live="polite">
                <div className="dl-progress-head">
                  <span className="dl-progress-title">
                    <Icon name="download" size={15} />
                    {activeVodTasks.length > 0 ? `正在下载 ${activeVodTasks.length} 集` : `有 ${errorVodTasks.length} 集下载失败`}
                  </span>
                  <span className="dl-progress-pct">{dlOverall}%</span>
                </div>
                <div className="dl-progress-bar" aria-hidden="true">
                  <i style={{ width: `${Math.max(0, Math.min(100, dlOverall))}%` }} />
                </div>
                <div className="dl-progress-sub">
                  <span className="dl-progress-current">
                    {dlCurrentTask
                      ? `${dlCurrentTask.episodeName || '第 ' + (dlCurrentTask.episodeIndex + 1) + ' 集'} · ${
                          dlCurrentTask.status === 'downloading'
                            ? `${dlCurrentTask.phase || '下载中'}${dlCurrentTask.detail ? ' ' + dlCurrentTask.detail : ''}`
                            : dlCurrentTask.status === 'resolving'
                              ? '解析播放地址'
                              : '排队中'
                        }`
                      : errorVodTasks[0]?.error || '下载失败，可重新选择该集重试'}
                  </span>
                  <span className="dl-progress-actions">
                    {activeVodTasks.length > 0 && (
                      <button type="button" className="dl-mini-btn" onClick={stopAllDownloads}>
                        取消全部
                      </button>
                    )}
                    <button type="button" className="dl-mini-btn" onClick={() => navigate('/library?tab=offline')}>
                      去片库查看
                    </button>
                  </span>
                </div>
                {downloadedCount > 0 && <span className="dl-progress-finished">本线路已下载 {downloadedCount} 集</span>}
              </div>
            )}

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
                const epTask = lineTaskByEp.get(ep.i);
                const epDownloaded = offlineEpSet.has(ep.i) || epTask?.status === 'done';
                const epDownloading = epTask && isDlActiveStatus(epTask.status);
                const epFailed = epTask?.status === 'error';
                return (
                  <button
                    key={ep.i}
                    type="button"
                    className={cls('ep-btn', isResume && 'is-resume', isWatched && 'is-watched', epDownloaded && 'is-downloaded', epDownloading && 'is-downloading', epFailed && 'is-dl-failed')}
                    onClick={() => goWatch(ep.i)}
                    title={
                      epDownloaded
                        ? `${ep.name}（已下载，可离线播放）`
                        : epDownloading
                          ? `${ep.name}（下载中 ${Math.round((epTask.percent || 0) * 100)}%）`
                          : epFailed
                            ? `${ep.name}（下载失败）`
                            : ep.name
                    }
                  >
                    <span>{ep.name}</span>
                    {isResume && <em>看到这</em>}
                    {isWatched && !isResume && !epDownloaded && <i className="ep-check"><Icon name="check" size={11} stroke={2.4} /></i>}
                    {epDownloaded && (
                      <i className="ep-dl is-done" aria-label="已下载">
                        <Icon name="download" size={10} stroke={2.4} />
                      </i>
                    )}
                    {!epDownloaded && epDownloading && (
                      <i className="ep-dl is-active" aria-label="下载中">
                        {epTask.status === 'downloading'
                          ? `${Math.max(1, Math.round((epTask.percent || 0) * 100))}%`
                          : epTask.status === 'resolving'
                            ? '解析'
                            : '等待'}
                      </i>
                    )}
                    {!epDownloaded && !epDownloading && epFailed && <i className="ep-dl is-error" aria-label="下载失败">!</i>}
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

      {/* ---------- 下载选集面板（挂到 body，避免被页面动画 transform 影响 fixed 定位） ---------- */}
      {dlOpen && createPortal(
        <div className="dl-modal-mask" onClick={() => setDlOpen(false)}>
          <div className="dl-modal" role="dialog" aria-modal="true" aria-label="下载选集" onClick={(e) => e.stopPropagation()}>
            <div className="dl-modal-head">
              <div>
                <h3>
                  <Icon name="download" size={17} /> 下载选集
                </h3>
                <p>
                  {detail.vod_name}
                  {currentLine?.name ? ` · ${currentLine.name}` : ''} · 共 {episodes.length} 集
                  {downloadedCount > 0 ? ` · 已下载 ${downloadedCount} 集` : ''}
                </p>
              </div>
              <button type="button" className="icon-btn" aria-label="关闭下载选集" onClick={() => setDlOpen(false)}>
                <Icon name="x" size={15} />
              </button>
            </div>

            {activeVodTasks.length > 0 && (
              <div className="dl-modal-progress">
                <div className="dl-progress-head">
                  <span className="dl-progress-title">
                    <Spinner size={14} /> 正在下载 {activeVodTasks.length} 集
                    {downloadedCount > 0 ? ` · 本线路已完成 ${downloadedCount} 集` : ''}
                  </span>
                  <span className="dl-progress-pct">{dlOverall}%</span>
                </div>
                <div className="dl-progress-bar" aria-hidden="true">
                  <i style={{ width: `${Math.max(0, Math.min(100, dlOverall))}%` }} />
                </div>
                <div className="dl-progress-sub">
                  <span className="dl-progress-current">
                    {dlCurrentTask
                      ? `${dlCurrentTask.episodeName} · ${dlCurrentTask.status === 'downloading' ? `${dlCurrentTask.phase || '下载中'}${dlCurrentTask.detail ? ' ' + dlCurrentTask.detail : ''}` : dlCurrentTask.status === 'resolving' ? '解析播放地址' : '排队中'}`
                      : '准备中…'}
                  </span>
                  <span className="dl-progress-actions">
                    <button type="button" className="dl-mini-btn" onClick={stopAllDownloads}>
                      取消全部
                    </button>
                    <button type="button" className="dl-mini-btn" onClick={() => { setDlOpen(false); navigate('/library?tab=offline'); }}>
                      去片库查看
                    </button>
                  </span>
                </div>
              </div>
            )}

            <div className="dl-modal-tools">
              <span>点选集切换勾选，再次点击取消</span>
              <div className="dl-modal-tool-btns">
                <button type="button" className="dl-mini-btn" onClick={selectAllUndownloaded}>
                  全选未下载
                </button>
                <button type="button" className="dl-mini-btn" onClick={() => setDlSel(new Set())} disabled={!dlSel.size}>
                  清空
                </button>
              </div>
            </div>

            <div className="dl-ep-list">
              {episodes.length === 0 && <div className="dl-ep-empty">当前线路没有可下载的剧集</div>}
              {episodes.map((ep, i) => {
                const task = lineTaskByEp.get(i);
                const done = offlineEpSet.has(i) || task?.status === 'done';
                const busy = task && isDlActiveStatus(task.status);
                const failed = task?.status === 'error';
                const selected = dlSel.has(i);
                return (
                  <button
                    key={i}
                    type="button"
                    className={cls('dl-ep-chip', selected && 'is-selected', done && 'is-done', busy && 'is-busy', failed && 'is-failed')}
                    disabled={done || busy}
                    onClick={() => toggleDlSel(i)}
                    title={ep.name}
                  >
                    <span className="dl-ep-check">{done ? <Icon name="check" size={11} stroke={2.6} /> : busy ? <Spinner size={11} /> : selected ? <Icon name="check" size={11} stroke={2.6} /> : null}</span>
                    <span className="dl-ep-name">{ep.name}</span>
                    <em className="dl-ep-state">
                      {done
                        ? '已下载'
                        : busy
                          ? task.status === 'downloading'
                            ? `${Math.max(1, Math.round((task.percent || 0) * 100))}%`
                            : task.status === 'resolving'
                              ? '解析中'
                              : '排队'
                          : failed
                            ? '重试'
                            : selected
                              ? '已选'
                              : ''}
                    </em>
                  </button>
                );
              })}
            </div>

            <div className="dl-modal-foot">
              <span className="dl-modal-count">
                已选 <strong>{dlSel.size}</strong> 集
                {episodes.length - dlSel.size > 0 && <em> · 可随时关闭面板，队列会继续下载</em>}
              </span>
              <div className="dl-modal-foot-btns">
                {activeVodTasks.length > 0 && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={stopAllDownloads}>
                    取消全部
                  </button>
                )}
                <button type="button" className="btn btn-primary" onClick={startBatchDownload} disabled={!dlSel.size}>
                  <Icon name="download" size={15} /> 开始下载（{dlSel.size}）
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {IS_MOBILE && (
        <div className="m-detail-bar">
          <button type="button" className="m-detail-play" onClick={primaryPlay} disabled={!lines.length}>
            <Icon name="play" size={17} /> {resume ? '从头播放' : '立即播放'}
          </button>
          {resume && (
            <button type="button" className="m-detail-continue" onClick={() => goWatch(resume.epIndex, resume.lineIndex, true)}>
              <Icon name="clock" size={15} /> 继续 {formatTime(resume.position)}
            </button>
          )}
          <button
            type="button"
            className={cls('m-detail-ico m-detail-dl', (dlOpen || activeVodTasks.length > 0) && 'is-on')}
            onClick={() => setDlOpen((v) => !v)}
            aria-label="下载选集"
            title="下载选集"
          >
            <Icon name="download" size={18} />
            {activeVodTasks.length > 0 && <i className="m-detail-dl-badge">{activeVodTasks.length}</i>}
          </button>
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