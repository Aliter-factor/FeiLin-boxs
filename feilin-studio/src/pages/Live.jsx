import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import { capacitorXhrSetup } from '../hlsShim';
import { api, errorText } from '../api';
import { Icon } from '../icons';
import { useApp } from '../store';
import { cls } from '../format';
import { exitFullscreen, isFullscreen, onFullscreenChange, toggleFullscreen } from '../fullscreen';
import { EmptyState, ErrorState, Spinner } from '../components/ui';

function healthDot(h) {
  if (!h) return 'unknown';
  return h.ok ? 'ok' : 'fail';
}

export default function Live() {
  const toast = useApp((s) => s.toast);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [groupName, setGroupName] = useState('');
  const [channelKey, setChannelKey] = useState('');
  const [filter, setFilter] = useState('');
  const [lineIdx, setLineIdx] = useState(0);
  const [health, setHealth] = useState({});
  const [probing, setProbing] = useState(false);

  const [status, setStatus] = useState('idle'); // idle | resolving | playing | error
  const [statusMsg, setStatusMsg] = useState('');
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(0.85);
  const [isFs, setIsFs] = useState(false);
  // 直播左上角频道 tag：播放中自动隐藏，鼠标移动/触摸/暂停时再出现
  const [tagOn, setTagOn] = useState(true);
  const tagTimerRef = useRef(0);

  const videoRef = useRef(null);
  const hlsRef = useRef(null);
  const stageRef = useRef(null);
  const reqRef = useRef(0);

  // 直播全屏：手机壳走原生横屏全屏，桌面走 DOM Fullscreen API
  useEffect(() => {
    setIsFs(isFullscreen());
    return onFullscreenChange((active) => setIsFs(Boolean(active)));
  }, []);
  useEffect(
    () => () => {
      if (isFullscreen()) void exitFullscreen();
    },
    []
  );

  const load = useCallback(
    async (force = false) => {
      if (force) setRefreshing(true);
      else setLoading(true);
      setError('');
      try {
        const res = await api.live.load(Boolean(force));
        setData(res);
        if (force) toast('直播频道列表已刷新', 'success');
        const [h] = await Promise.all([api.live.health().catch(() => ({}))]);
        setHealth(h || {});
      } catch (err) {
        setError(errorText(err));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [toast]
  );

  useEffect(() => {
    load(false);
  }, [load]);

  const groups = data?.groups || [];
  const currentGroup = useMemo(() => groups.find((g) => g.name === groupName) || groups[0], [groups, groupName]);
  const channels = useMemo(() => {
    const kw = filter.trim().toLowerCase();
    const list = currentGroup?.channels || [];
    return kw ? list.filter((c) => c.name.toLowerCase().includes(kw)) : list;
  }, [currentGroup, filter]);

  // keep selections valid
  useEffect(() => {
    if (!groups.length) return;
    if (!currentGroup || currentGroup.name !== groupName) setGroupName(groups[0].name);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups]);

  useEffect(() => {
    if (!currentGroup) return;
    const stillThere = currentGroup.channels?.some((c) => c.name === channelKey);
    if (!stillThere) {
      setChannelKey(currentGroup.channels?.[0]?.name || '');
      setLineIdx(0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentGroup]);

  const channel = useMemo(() => currentGroup?.channels?.find((c) => c.name === channelKey) || null, [currentGroup, channelKey]);
  const urls = channel?.urls || [];
  const currentUrl = urls[lineIdx]?.url || '';

  const destroyHls = () => {
    if (hlsRef.current) {
      try {
        hlsRef.current.destroy();
      } catch { /* ignore */ }
      hlsRef.current = null;
    }
  };

  // attach current channel line
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !channel) return;
    const id = ++reqRef.current;
    destroyHls();
    v.pause();
    v.removeAttribute('src');
    v.load();
    setPlaying(false);
    if (!currentUrl) {
      setStatus('error');
      setStatusMsg('这个频道没有可用的线路');
      return;
    }
    setStatus('resolving');
    setStatusMsg('正在接通信号…');

    (async () => {
      try {
        let finalUrl = currentUrl;
        let referer = '';
        if (/^(huya|douyin):\/\//i.test(finalUrl)) {
          const r = await api.live.resolve(finalUrl);
          finalUrl = r?.url || '';
          referer = r?.referer || '';
          if (!finalUrl) throw new Error('直播间没有返回可用信号');
        }
        if (id !== reqRef.current) return;
        setStatus('playing');
        setStatusMsg('');
        const isHls = /\.m3u8(\?|#|$)/i.test(finalUrl) || finalUrl.includes('.m3u8');
        const tryPlay = () => {
          if (id !== reqRef.current) return;
          v.play().catch(() => {});
        };
        if (isHls && Hls.isSupported()) {
          const hls = new Hls({ enableWorker: true, lowLatencyMode: false, maxBufferLength: 24, manifestLoadingMaxRetry: 2, fragLoadingMaxRetry: 2, xhrSetup: capacitorXhrSetup });
          hlsRef.current = hls;
          hls.loadSource(finalUrl);
          hls.attachMedia(v);
          hls.on(Hls.Events.MANIFEST_PARSED, tryPlay);
          hls.on(Hls.Events.ERROR, (_e, d) => {
            if (id !== reqRef.current || !d.fatal) return;
            if (d.type === Hls.ErrorTypes.MEDIA_ERROR) {
              try { hls.recoverMediaError(); return; } catch { /* ignore */ }
            }
            setStatus('error');
            setStatusMsg(`信号中断（${d.details || '网络错误'}），换一条线路试试。`);
          });
        } else {
          if (referer) {
            // best-effort referer hint for hotlink-protected streams
            try { v.crossOrigin = 'anonymous'; } catch { /* ignore */ }
          }
          v.src = finalUrl;
          v.load();
          v.addEventListener('loadedmetadata', tryPlay, { once: true });
        }
      } catch (err) {
        if (id !== reqRef.current) return;
        setStatus('error');
        setStatusMsg(errorText(err));
      }
    })();

    return () => {
      destroyHls();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel?.name, currentUrl]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.volume = volume;
    v.muted = muted;
  }, [volume, muted, channel?.name]);

  const showTag = () => {
    setTagOn(true);
    clearTimeout(tagTimerRef.current);
    if (playing && status === 'playing') {
      tagTimerRef.current = setTimeout(() => setTagOn(false), 2800);
    }
  };
  useEffect(() => {
    clearTimeout(tagTimerRef.current);
    setTagOn(true);
    if (playing && status === 'playing') {
      tagTimerRef.current = setTimeout(() => setTagOn(false), 2800);
    }
    return () => clearTimeout(tagTimerRef.current);
  }, [playing, status, channel?.name, lineIdx]);
  useEffect(() => () => clearTimeout(tagTimerRef.current), []);

  const probe = async () => {
    if (probing || !urls.length) return;
    setProbing(true);
    try {
      const res = await api.live.probe(urls.map((u) => u.url), { force: true });
      setHealth(res || {});
      const ok = Object.values(res || {}).filter((h) => h?.ok).length;
      toast(`线路体检完成：${ok}/${urls.length} 条可播`, ok ? 'success' : 'error');
    } catch (err) {
      toast('体检失败：' + errorText(err), 'error');
    } finally {
      setProbing(false);
    }
  };

  const sources = data?.sources || [];
  const totalChannels = data?.total || 0;

  if (loading && !data) {
    return (
      <div className="page page-live">
        <div className="page-head">
          <h1 className="page-title">电视直播</h1>
          <p className="page-desc">按分组浏览频道，自动合并同名频道的多条线路，并给每条线路做体检。</p>
        </div>
        <div className="live-loading">
          <Spinner size={20} /> 正在整理直播频道…
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="page page-live">
        <div className="page-head">
          <h1 className="page-title">电视直播</h1>
        </div>
        <ErrorState title="直播频道没能加载出来" message={error} onRetry={() => load(false)} />
      </div>
    );
  }

  return (
    <div className="page page-live">
      <div className="page-head page-head-row">
        <div>
          <h1 className="page-title">电视直播</h1>
          <p className="page-desc">按分组浏览频道，自动合并同名频道的多条线路，并给每条线路做体检。</p>
        </div>
        <div className="head-actions">
          <span className="live-total">{groups.length} 个分组 · {totalChannels} 个频道</span>
          <button type="button" className="btn btn-soft" onClick={() => load(true)} disabled={refreshing}>
            <Icon name="refresh" size={15} className={refreshing ? 'spin' : ''} /> {refreshing ? '刷新中' : '刷新频道'}
          </button>
        </div>
      </div>

      {groups.length === 0 ? (
        <EmptyState
          title="还没有直播频道"
          text="在配置源里添加带直播列表（m3u / txt）的订阅，或者刷新一下频道列表。内置频道表也会在离线时兜底。"
          art="hero"
          actions={
            <button type="button" className="btn btn-primary" onClick={() => load(true)}>
              <Icon name="refresh" size={15} /> 重新加载
            </button>
          }
        />
      ) : (
        <div className="live-layout">
          <aside className="live-side">
            <div className="live-filter">
              <Icon name="search" size={15} />
              <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="筛选频道…" aria-label="筛选频道" />
              {filter && (
                <button type="button" className="icon-btn" aria-label="清空筛选" onClick={() => setFilter('')}>
                  <Icon name="x" size={13} />
                </button>
              )}
            </div>
            <div className="live-groups">
              {groups.map((g) => (
                <button
                  key={g.name}
                  type="button"
                  className={cls('live-group', currentGroup?.name === g.name && 'is-active')}
                  onClick={() => {
                    setGroupName(g.name);
                    setFilter('');
                  }}
                >
                  <span>{g.name}</span>
                  <em>{g.channels.length}</em>
                </button>
              ))}
            </div>
            <div className="live-channels" role="listbox" aria-label="频道列表">
              {channels.map((c) => (
                <button
                  key={c.name}
                  type="button"
                  role="option"
                  aria-selected={channel?.name === c.name}
                  className={cls('live-ch', channel?.name === c.name && 'is-active')}
                  onClick={() => {
                    setChannelKey(c.name);
                    setLineIdx(0);
                  }}
                >
                  <span className="live-logo">
                    {c.logo ? <img src={c.logo} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.display = 'none'; }} /> : null}
                    <b>{c.name.slice(0, 1)}</b>
                  </span>
                  <span className="live-ch-name">{c.name}</span>
                  {c.urls.length > 1 && <span className="live-ch-lines">{c.urls.length} 线</span>}
                </button>
              ))}
              {channels.length === 0 && <div className="live-none">这个分组里没有匹配「{filter}」的频道</div>}
            </div>

            <div className="live-sources">
              <div className="live-sources-title">频道来源</div>
              {sources.map((s, i) => (
                <div key={i} className={cls('live-source', s.error && 'is-fail')} title={s.error || s.url}>
                  <i />
                  <span>{s.name}</span>
                  <em>{s.error ? '失败' : `${s.channels} 个`}</em>
                </div>
              ))}
            </div>
          </aside>

          <section className="live-main">
            <div
              className="live-stage"
              ref={stageRef}
              onPointerMove={showTag}
              onPointerDown={showTag}
              onMouseEnter={showTag}
            >
              <video
                ref={videoRef}
                className="live-video"
                playsInline
                onClick={() => {
                  const v = videoRef.current;
                  if (!v || !channel) return;
                  if (v.paused) v.play().catch(() => {});
                  else v.pause();
                }}
                onPlaying={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onWaiting={() => setPlaying(false)}
              />
              {!channel && (
                <div className="live-placeholder">
                  <Icon name="tv" size={40} stroke={1.3} />
                  <span>从左边选一个频道开始看</span>
                </div>
              )}
              {channel && (status === 'resolving' || status === 'idle') && (
                <div className="live-placeholder">
                  <Spinner size={22} />
                  <span>{statusMsg || '正在接通信号…'}</span>
                </div>
              )}
              {channel && status === 'error' && (
                <div className="live-placeholder is-error">
                  <Icon name="alert" size={28} />
                  <strong>这个频道暂时没信号</strong>
                  <span>{statusMsg}</span>
                  <button type="button" className="btn btn-soft btn-sm" onClick={() => setLineIdx((i) => (urls.length > 1 ? (i + 1) % urls.length : i))}>
                    <Icon name="refresh" size={14} /> 换下一条线路
                  </button>
                </div>
              )}
              {channel && status === 'playing' && !playing && (
                <button
                  type="button"
                  className="live-bigplay"
                  aria-label="播放"
                  onClick={() => videoRef.current?.play().catch(() => {})}
                >
                  <Icon name="play" size={30} />
                </button>
              )}
              {channel && (
                <div className={cls('live-overlay', !tagOn && 'is-hidden')}>
                  <div className="live-overlay-name">
                    <strong>{channel.name}</strong>
                    <span>{currentGroup?.name} · {urls[lineIdx]?.source || ''}</span>
                  </div>
                </div>
              )}
              {channel && status === 'playing' && (
                <div className="live-controls">
                  <button type="button" className="pc-btn" aria-label={playing ? '暂停' : '播放'} onClick={() => (playing ? videoRef.current?.pause() : videoRef.current?.play().catch(() => {}))}>
                    <Icon name={playing ? 'pause' : 'play'} size={20} />
                  </button>
                  <button type="button" className="pc-btn" aria-label={muted ? '取消静音' : '静音'} onClick={() => setMuted((m) => !m)}>
                    <Icon name={muted ? 'mute' : 'volume'} size={18} />
                  </button>
                  <input
                    type="range"
                    className="vol-slider"
                    min={0}
                    max={1}
                    step={0.01}
                    value={muted ? 0 : volume}
                    aria-label="音量"
                    style={{ '--fill': `${(muted ? 0 : volume) * 100}%` }}
                    onChange={(e) => {
                      setVolume(Number(e.target.value));
                      setMuted(false);
                    }}
                  />
                  <span className="live-live-dot"><i /> LIVE</span>
                  <div className="pc-spacer" />
                  <button type="button" className="pc-btn" aria-label="刷新信号" title="重新接通" onClick={() => setLineIdx((i) => i)}>
                    <Icon name="refresh" size={17} />
                  </button>
                  <button
                    type="button"
                    className="pc-btn"
                    aria-label={isFs ? '退出全屏' : '全屏'}
                    onClick={() => void toggleFullscreen(stageRef.current, { landscape: true })}
                  >
                    <Icon name={isFs ? 'exitFullscreen' : 'fullscreen'} size={18} />
                  </button>
                </div>
              )}
            </div>

            {channel && (
              <div className="live-lines">
                <div className="live-lines-head">
                  <h3>
                    <Icon name="activity" size={15} /> 线路选择
                    <span>{channel.name} · {urls.length} 条线路</span>
                  </h3>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={probe} disabled={probing}>
                    {probing ? <Spinner size={13} /> : <Icon name="activity" size={14} />} {probing ? '体检中…' : '体检全部线路'}
                  </button>
                </div>
                <div className="live-line-list">
                  {urls.map((u, i) => {
                    const h = health[u.url];
                    return (
                      <button
                        key={u.url + i}
                        type="button"
                        className={cls('live-line', i === lineIdx && 'is-active')}
                        onClick={() => setLineIdx(i)}
                      >
                        <span className={cls('health-dot', `is-${healthDot(h)}`)} />
                        <span className="live-line-main">
                          <strong>线路 {i + 1} · {u.source || '未知来源'}</strong>
                          <em>
                            {h ? (h.ok ? `可播 · ${h.ms}ms${h.height ? ` · ${h.height}P` : ''}` : `不可用 · ${h.error || '检测失败'}`) : '尚未体检'}
                          </em>
                        </span>
                        {i === lineIdx && <span className="live-line-cur">当前</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}