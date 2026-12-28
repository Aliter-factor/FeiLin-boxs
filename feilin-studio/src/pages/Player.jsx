import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import { capacitorXhrSetup } from '../hlsShim';
import { createHlsAccelerator } from '../hlsAccel';
import { api, errorText } from '../api';
import { Icon } from '../icons';
import { useApp } from '../store';
import { navigate, registerBackHandler, smartBack, useRoute } from '../router';
import { exitFullscreen, isFullscreen, onFullscreenChange, toggleFullscreen as toggleFs } from '../fullscreen';
import { castDiscover, castPlay, castStop, isCastSupported } from '../cast';
import { ANIM_SETS, OPEN_ANIM_IDS, IDLE_ANIM_IDS, FEILIN_LINES } from '../mascot/rig';
import { cls, clamp, formatTime, timecode, bucketOfTypeName } from '../format';
import { FeilinCanvas } from '../components/Feilin';
import { WindowControls } from '../components/Shell';
import { Spinner, Toggle, useOutside } from '../components/ui';
import AiPanel from '../components/AiPanel';
import { IS_LOW_TIER, IS_MID_TIER } from '../deviceProfile';
import { downloadOffline, findOfflineItem, formatOfflineSize, getOfflineItem, getOfflinePlayback, isHlsUrl } from '../offline';

const VOL_KEY = 'feilin:volume';
const RATE_KEY = 'feilin:rate';
const RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];
const FF_RATE_KEY = 'feilin:ffRate';
const FF_RATES = [2, 3, 4, 5];
const BRIGHT_MIN = 0.15;
const BRIGHT_MAX = 1.35; // 允许在片源原始亮度（1.0）之上继续提亮，避免上滑没反应

function loadNum(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  } catch {
    return fallback;
  }
}

function buildWatchUrl({ siteKey, vodId, lineIndex, epIndex, name, pic }) {
  const q = new URLSearchParams({ line: String(lineIndex), ep: String(epIndex), name: name || '', pic: pic || '' });
  return `/watch/${encodeURIComponent(siteKey)}/${encodeURIComponent(String(vodId))}?${q.toString()}`;
}

function PlayerToasts() {
  const toasts = useApp((s) => s.toasts);
  const dismiss = useApp((s) => s.dismissToast);
  return (
    <div className="toasts toasts-player" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={cls('toast', `tone-${t.tone || 'info'}`)}>
          <span className="toast-mark">
            <Icon name={t.tone === 'error' ? 'alert' : t.tone === 'success' ? 'check' : 'info'} size={15} />
          </span>
          <span className="toast-text">{t.message}</span>
          <button type="button" className="toast-x" aria-label="关闭提示" onClick={() => dismiss(t.id)}>
            <Icon name="x" size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}

export default function Player() {
  const route = useRoute();
  // 离线片库入口：/offline/<缓存id>，不依赖网络详情/解析接口，直接播放本地 Blob
  const isOfflineRoute = route.segments[0] === 'offline';
  const offlineId = isOfflineRoute ? decodeURIComponent(route.segments[1] || '') : '';
  const siteKey = isOfflineRoute ? '' : route.segments[1] || '';
  const vodId = isOfflineRoute ? '' : route.segments[2] || '';
  const settings = useApp((s) => s.settings) || {};
  const toast = useApp((s) => s.toast);
  const bumpLibrary = useApp((s) => s.bumpLibrary);
  const patchSettings = useApp((s) => s.patchSettings);

  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(true);
  const [detailErr, setDetailErr] = useState('');
  const [lineIndex, setLineIndex] = useState(() => Math.max(0, parseInt(route.query.line || '0', 10) || 0));
  const [epIndex, setEpIndex] = useState(() => Math.max(0, parseInt(route.query.ep || '0', 10) || 0));

  const [phase, setPhase] = useState('boot'); // boot | resolving | ready | error
  const [resolveInfo, setResolveInfo] = useState(null);
  const [playUrl, setPlayUrl] = useState('');
  const [mediaError, setMediaError] = useState('');
  const [nonce, setNonce] = useState(0);

  const [playing, setPlaying] = useState(false);
  const [starting, setStarting] = useState(true);
  const [waiting, setWaiting] = useState(false);
  const [ended, setEnded] = useState(false);
  const [scrubbing, setScrubbing] = useState(false);
  const [scrubInfo, setScrubInfo] = useState(null); // { pct, t, dur } 拖动进度条时的居中预览卡
  const [scrubThumb, setScrubThumb] = useState(''); // 当前预览帧（从 video 实时抽帧）
  const [scrubFrameReady, setScrubFrameReady] = useState(false); // 目标帧是否已对到
  const [scrubSub, setScrubSub] = useState(''); // 可选字幕轨当前文本
  const [countdown, setCountdown] = useState(null);

  const [volume, setVolume] = useState(() => clamp(loadNum(VOL_KEY, 0.8), 0, 1));
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState(() => {
    const r = loadNum(RATE_KEY, 1);
    return RATES.includes(r) ? r : 1;
  });
  // 长按屏幕快进的倍速（2×~5×，可在倍速菜单里选）
  const [ffRate, setFfRate] = useState(() => {
    const r = loadNum(FF_RATE_KEY, 3);
    return FF_RATES.includes(r) ? r : 3;
  });
  const [levels, setLevels] = useState([]);
  const [level, setLevel] = useState(-1);

  const [controlsOn, setControlsOn] = useState(true);
  const [drawer, setDrawer] = useState(null); // null | 'eps' | 'ai' | 'info'
  const [menu, setMenu] = useState(null); // null | 'anim' | 'rate' | 'quality'
  const [isFs, setIsFs] = useState(false);
  const [autoNext, setAutoNext] = useState(true);
  // 锁屏（防误触）：锁定后忽略画面点击、鼠标唤醒与快捷键；解锁按钮默认自动淡出，轻点屏幕再显示
  const [locked, setLocked] = useState(false);
  const [lockUiVisible, setLockUiVisible] = useState(false);
  // 解锁后短暂隐藏左侧锁按钮：解锁钮与锁按钮位置接近，避免同一次连点/残影抬手立刻又把画面锁上
  const [lockTriggerSuppressed, setLockTriggerSuppressed] = useState(false);
  // 离线缓存：当前播放是否来自离线缓存，以及缓存任务进度
  const [offlineMeta, setOfflineMeta] = useState(null);
  const [offlineRouteMeta, setOfflineRouteMeta] = useState(null);
  const [cacheState, setCacheState] = useState(null); // { status:'downloading'|'done'|'error', percent, phase, detail, error? }
  // 手机手势：左半屏上下滑=画面亮度，右半屏上下滑=本片音量。只作用于当前播放，不进系统设置、不落本地存储
  const [brightness, setBrightness] = useState(1); // 0.15 ~ 1.35（1 = 片源原始亮度）
  const [swipeVol, setSwipeVol] = useState(null); // null = 跟随控制栏音量；0~1 = 本次手势临时音量
  const [swipeHud, setSwipeHud] = useState(null); // { kind: 'bright'|'volume', pct, muted? }
  // 长按屏幕快进：按住超过 380ms 按所选倍速（2×~5×）快进，松手恢复；只临时改 playbackRate
  const [ffActive, setFfActive] = useState(false);
  // 观影时显示的实时时钟（当前系统时间）
  const [now, setNow] = useState(() => new Date());
  // 跳过片头片尾：当前落入的区间（null | 'intro' | 'outro'）；提示只短暂出现，不常驻
  const [skipCue, setSkipCue] = useState(null);
  const [skipCueVisible, setSkipCueVisible] = useState(false);
  const skipCueRef = useRef(null);
  const skipCueTimerRef = useRef(null);
  // 投屏（DLNA）：当前投屏设备、扫描到的设备列表、扫描/连接状态
  const [castDevice, setCastDevice] = useState(null);
  const [castDevices, setCastDevices] = useState([]);
  const [castScanning, setCastScanning] = useState(false);
  const [castError, setCastError] = useState('');
  const [castBusy, setCastBusy] = useState('');
  const castOk = useMemo(() => isCastSupported(), []);

  const [animOpen, setAnimOpen] = useState(() => {
    const v = settings.mascotAnimOpen || settings.mascotSet || 'auto';
    return OPEN_ANIM_IDS.includes(v) ? v : 'auto';
  });
  const [animIdle, setAnimIdle] = useState(() => (IDLE_ANIM_IDS.includes(settings.mascotAnimIdle) ? settings.mascotAnimIdle : 'nap'));
  const [bubble, setBubble] = useState(null);

  const playerRef = useRef(null);
  const stageRef = useRef(null);
  const videoRef = useRef(null);
  const hlsRef = useRef(null);
  const barRef = useRef(null);
  const playedRef = useRef(null);
  const bufRef = useRef(null);
  const headRef = useRef(null);
  const curTimeRef = useRef(null);
  const durRef = useRef(null);
  const tipRef = useRef(null);
  const bubbleRef = useRef(null);
  const rigRef = useRef(null);
  const hitRef = useRef(null);
  const menuRef = useRef(null);

  const scrubRef = useRef({ active: false, pct: 0 });
  const resumeRef = useRef(null); // {lineIndex, epIndex, position}
  const appliedResumeRef = useRef(false);
  const lastRecordRef = useRef(0);
  const startedRef = useRef(false);
  const playingRef = useRef(false);
  const endedRef = useRef(false);
  const indexRef = useRef({ lineIndex, epIndex });
  const detailRef = useRef(null);
  const rateRef = useRef(rate);
  const idleTimerRef = useRef(0);
  const bubbleTimerRef = useRef(0);
  const controlsOnRef = useRef(true);
  const drawerRef = useRef(null);
  const lockedRef = useRef(false);
  const lockedAtRef = useRef(0);
  const lockUiTimerRef = useRef(0);
  const lockTriggerTimerRef = useRef(0);
  const lockGuardRef = useRef(0);
  const offlinePlayRef = useRef(null); // { id, kind, isOffline, release }
  const cacheAbortRef = useRef(null);
  const isOfflineRouteRef = useRef(isOfflineRoute);
  isOfflineRouteRef.current = isOfflineRoute;
  const castDeviceRef = useRef(null);
  const lastCastUrlRef = useRef('');
  const castScanSeq = useRef(0);
  const gestureRef = useRef({ active: false, id: -1, side: '', startX: 0, startY: 0, startVal: 0, moved: false, axis: '', ff: false, scrubBase: 0, scrubSpan: 1, scrubStartX: 0, yStartY: 0 });
  const swipeHudTimerRef = useRef(0);
  const brightnessRef = useRef(1);
  const swipeVolRef = useRef(null);
  const suppressClickRef = useRef(0);
  const FF_DELAY = 650; // 长按快进：按住约 0.65 秒几乎不动才触发，避免上下滑亮度/音量时误触
  const SCRUB_HOLD_MS = 900; // 胶片条触摸：按住不松手约 0.9 秒才进入拖动对帧状态（轻滑松手只做直接定位）
  const ffRef = useRef({ active: false, timer: 0, startAt: 0, prevRate: 1, rate: 3 });
  const ffRateRef = useRef(ffRate);
  // 胶片条拖动对帧状态
  const scrubCanvasRef = useRef(null);
  const scrubWasPlayingRef = useRef(false);
  const lastScrubSeekRef = useRef(0);
  const scrubSeekTimerRef = useRef(0);
  const scrubTargetRef = useRef(-1);
  // 同一时间只允许一个 seek 在路上，新的目标合并到下一次 seeked 后立刻补发，避免 HLS 连续 seek 排队导致对帧越来越慢
  const scrubBusyRef = useRef(false);
  const scrubPendingRef = useRef(false);
  const scrubSafetyRef = useRef(0);
  const scrubSeekTargetRef = useRef(-1); // 当前在途 seek 的目标秒数
  const scrubPollRef = useRef(0);
  const scrubRvfcRef = useRef(null);
  const scrubLastUrlRef = useRef('');
  const scrubReadyRef = useRef(false);
  const scrubFrameTimeRef = useRef(-1); // 预览缩略图实际对应的媒体时间（rVFC metadata.mediaTime）
  const scrubFallbackRef = useRef(0); // rVFC 不可用/丢回调时的兜底定时器
  const accelRef = useRef(null); // 当前 HLS 预取加速器（拖动对帧时 warmAt 目标分片）
  const barPressRef = useRef({ active: false, timer: 0, ff: false, moved: false, canceled: false, id: -1, startX: 0, startY: 0, pct: 0 });
  const barWinCleanupRef = useRef(null); // 胶片条拖动期间挂到 window 的兜底监听（Android WebView 指针捕获偶尔会丢）
  const ffGuardRef = useRef(0); // 快进松手后的极短防误触窗口，避免同一抬手把胶片条拖走
  const skipDoneRef = useRef({ intro: false, outro: false });
  const effectiveVolume = clamp(swipeVol == null ? (muted ? 0 : volume) : swipeVol, 0, 1);
  const effectiveVolumeRef = useRef(effectiveVolume);

  controlsOnRef.current = controlsOn;
  drawerRef.current = drawer;
  lockedRef.current = locked;
  castDeviceRef.current = castDevice;
  brightnessRef.current = brightness;
  swipeVolRef.current = swipeVol;
  effectiveVolumeRef.current = effectiveVolume;

  indexRef.current = { lineIndex, epIndex };
  detailRef.current = detail;
  playingRef.current = playing;
  endedRef.current = ended;
  rateRef.current = rate;
  ffRateRef.current = ffRate;

  const lines = detail?.lines || [];
  const currentLine = lines[lineIndex] || lines[0];
  const episodes = currentLine?.episodes || [];
  const ep = episodes[epIndex];
  const epName = ep?.name || `第 ${epIndex + 1} 集`;
  const hasPrev = epIndex > 0;
  const hasNext = epIndex < episodes.length - 1;
  // 跳过片头片尾配置（来自设置，缺省 90s / 60s / 自动开）
  const skipIntroOn = settings.skipIntro !== false;
  const skipOutroOn = settings.skipOutro !== false;
  const skipAuto = settings.skipAuto !== false;
  const skipIntroSec = clamp(Number(settings.skipIntroSec) || 90, 5, 600);
  const skipOutroSec = clamp(Number(settings.skipOutroSec) || 60, 5, 600);

  const say = useCallback((text, ms = 2400) => {
    if (settings.mascotOn === false) return;
    setBubble({ text, id: Date.now() });
    clearTimeout(bubbleTimerRef.current);
    bubbleTimerRef.current = setTimeout(() => setBubble(null), ms);
  }, [settings.mascotOn]);

  useEffect(() => () => clearTimeout(bubbleTimerRef.current), []);

  // ---------------- load detail ----------------
  useEffect(() => {
    let alive = true;
    setDetailLoading(true);
    setDetailErr('');
    setPhase('boot');
    setDetail(null);
    setPlayUrl('');
    setMediaError('');
    setOfflineRouteMeta(null);
    setOfflineMeta(null);
    setCacheState(null);
    appliedResumeRef.current = false;
    resumeRef.current = null;
    startedRef.current = false;
    setEnded(false);
    setPlaying(false);
    setStarting(true);
    setLevels([]);
    setLevel(-1);

    if (isOfflineRoute) {
      (async () => {
        try {
          const meta = await getOfflineItem(offlineId);
          if (!alive) return;
          if (!meta) {
            setDetailErr('离线缓存不存在或已被删除，请回离线片库重新缓存。');
            return;
          }
          setOfflineRouteMeta(meta);
          setOfflineMeta(meta);
          setDetail({
            vod_name: meta.title || '离线影片',
            vod_pic: meta.poster || '',
            siteName: meta.sourceName || '',
            lines: [],
          });
        } catch (err) {
          if (alive) setDetailErr(errorText(err));
        } finally {
          if (alive) setDetailLoading(false);
        }
      })();
      return () => {
        alive = false;
      };
    }

    (async () => {
      try {
        const d = await api.detail.get(siteKey, vodId);
        if (!alive) return;
        setDetail(d);
        const ls = d.lines || [];
        if (!ls.length) {
          setDetailErr('这个片源没有解析出任何播放线路，回详情页换个片源试试。');
        }
        // resume record
        try {
          const lib = await api.library.get();
          if (!alive) return;
          const rec = (lib.history || [])
            .flatMap((g) => g.items || [])
            .find((h) => h.siteKey === siteKey && String(h.vodId) === String(vodId) && h.lineIndex === lineIndex && h.epIndex === epIndex);
          if (rec && rec.position > 5) {
            resumeRef.current = { lineIndex: rec.lineIndex, epIndex: rec.epIndex, position: rec.position, duration: rec.duration };
          }
        } catch {
          /* ignore */
        }
      } catch (err) {
        if (alive) setDetailErr(errorText(err));
      } finally {
        if (alive) setDetailLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siteKey, vodId, isOfflineRoute, offlineId]);

  // normalize invalid line / ep once detail arrives
  useEffect(() => {
    if (!detail) return;
    const ls = detail.lines || [];
    if (!ls.length) return;
    let li = lineIndex;
    if (!ls[li]?.episodes?.length) li = Math.max(0, ls.findIndex((l) => l.episodes?.length));
    if (li !== lineIndex) {
      setLineIndex(li);
      setEpIndex(0);
      return;
    }
    const eps = ls[li]?.episodes || [];
    if (!eps[epIndex]) setEpIndex(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail]);

  // keep hash in sync (deep-link / reload friendly)
  useEffect(() => {
    if (!detail || isOfflineRoute) return;
    const url = buildWatchUrl({ siteKey, vodId, lineIndex, epIndex, name: detail.vod_name, pic: detail.vod_pic });
    navigate(url, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail, lineIndex, epIndex]);

  // ---------------- resolve play url ----------------
  useEffect(() => {
    if (!detail) return;
    const releasePrevOffline = () => {
      const prev = offlinePlayRef.current;
      if (prev && prev.isOffline) {
        try {
          prev.release();
        } catch {
          /* ignore */
        }
      }
      offlinePlayRef.current = null;
    };

    if (isOfflineRoute) {
      if (!offlineRouteMeta) return;
      let alive = true;
      setPhase('resolving');
      setResolveInfo(null);
      setPlayUrl('');
      setMediaError('');
      setEnded(false);
      setStarting(true);
      setWaiting(false);
      setLevels([]);
      setLevel(-1);
      (async () => {
        releasePrevOffline();
        try {
          const pb = await getOfflinePlayback(offlineRouteMeta);
          if (!alive) {
            pb.release();
            return;
          }
          offlinePlayRef.current = { id: offlineRouteMeta.id, kind: pb.kind, isOffline: true, release: pb.release };
          setOfflineMeta(offlineRouteMeta);
          setResolveInfo({ raw: offlineRouteMeta.sourceUrl, ok: true, url: pb.url, offline: true, attempts: [] });
          setPlayUrl(pb.url);
          setPhase('ready');
        } catch (err) {
          if (!alive) return;
          setResolveInfo({ raw: offlineRouteMeta.sourceUrl, ok: false, error: errorText(err), attempts: [] });
          setPhase('error');
        }
      })();
      return () => {
        alive = false;
      };
    }

    const eps = detail.lines?.[lineIndex]?.episodes || [];
    const cur = eps[epIndex];
    if (!cur) return;
    let alive = true;
    setPhase('resolving');
    setResolveInfo(null);
    setPlayUrl('');
    setMediaError('');
    setEnded(false);
    setStarting(true);
    setWaiting(false);
    setLevels([]);
    setLevel(-1);
    (async () => {
      releasePrevOffline();
      try {
        // 先看这一集是否已经缓存到离线片库：有就直接走本地 Blob，无网也能播
        const cached = await findOfflineItem({ url: cur.url, sourceKey: siteKey, detailId: vodId, episodeIndex: epIndex });
        if (!alive) return;
        if (cached) {
          try {
            const pb = await getOfflinePlayback(cached);
            if (!alive) {
              pb.release();
              return;
            }
            offlinePlayRef.current = { id: cached.id, kind: pb.kind, isOffline: true, release: pb.release };
            setOfflineMeta(cached);
            setResolveInfo({ raw: cur.url, ok: true, url: pb.url, offline: true, attempts: [] });
            setPlayUrl(pb.url);
            setPhase('ready');
            return;
          } catch (e) {
            // 离线数据损坏：回退到在线解析
            setOfflineMeta(null);
          }
        }
        const res = await api.parse.resolve(cur.url, {});
        if (!alive) return;
        setResolveInfo({ raw: cur.url, ...res });
        if (res.ok && res.url) {
          setPlayUrl(res.url);
          setPhase('ready');
        } else {
          setPhase('error');
        }
      } catch (err) {
        if (!alive) return;
        setResolveInfo({ raw: cur.url, ok: false, error: errorText(err), attempts: [] });
        setPhase('error');
      }
    })();
    return () => {
      alive = false;
      const curRef = offlinePlayRef.current;
      if (curRef && curRef.isOffline) {
        offlinePlayRef.current = null;
        // 稍等片刻再释放 Blob URL，避免旧 hls 实例销毁前因地址失效触发一次误报错
        setTimeout(() => {
          try {
            curRef.release();
          } catch {
            /* ignore */
          }
        }, 900);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail, lineIndex, epIndex, nonce, isOfflineRoute, offlineRouteMeta, siteKey, vodId]);

  // ---------------- attach media ----------------
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !playUrl || phase !== 'ready') return;
    let disposed = false;
    let accel = null;
    const destroyHls = () => {
      if (accelRef.current === accel) accelRef.current = null;
      if (accel) {
        try {
          accel.destroy();
        } catch {
          /* ignore */
        }
        accel = null;
      }
      if (hlsRef.current) {
        try {
          hlsRef.current.destroy();
        } catch {
          /* ignore */
        }
        hlsRef.current = null;
      }
    };
    destroyHls();
    v.pause();
    v.removeAttribute('src');
    v.load();

    const offlineMode = !!(offlinePlayRef.current && offlinePlayRef.current.isOffline);
    const isHls = offlineMode ? offlinePlayRef.current.kind === 'hls' : isHlsUrl(playUrl) || playUrl.includes('.m3u8');
    const tryPlay = () => {
      if (disposed || !videoRef.current) return;
      const p = v.play();
      if (p?.catch) p.catch(() => {});
    };

    if (isHls && Hls.isSupported()) {
      // 多连接分片预取加速：单连接源只有 100~200KB/s 时也能撑住 3Mbps 播放
      // 低配机降为单连接 + 小预取窗口，避免多个 ArrayBuffer 同时驻留压垮内存
      // 离线播放走本地 Blob，不需要预取加速器与 worker
      if (!offlineMode) {
        try {
          accel = createHlsAccelerator(Hls, {
            concurrency: IS_LOW_TIER ? 1 : IS_MID_TIER ? 2 : 4,
            ahead: IS_LOW_TIER ? 2 : IS_MID_TIER ? 4 : 8,
          });
        } catch {
          accel = null;
        }
      }
      const hlsConfig = {
        enableWorker: !IS_LOW_TIER && !offlineMode,
        lowLatencyMode: false,
        backBufferLength: IS_LOW_TIER ? 15 : IS_MID_TIER ? 45 : 90,
        maxBufferLength: IS_LOW_TIER ? 12 : IS_MID_TIER ? 20 : 30,
        maxBufferSize: IS_LOW_TIER ? 24 * 1000 * 1000 : IS_MID_TIER ? 45 * 1000 * 1000 : 60 * 1000 * 1000,
        capLevelToPlayerSize: IS_LOW_TIER,
        fragLoadingMaxRetry: IS_LOW_TIER ? 2 : 3,
        manifestLoadingMaxRetry: 2,
        xhrSetup: offlineMode ? undefined : capacitorXhrSetup,
      };
      if (accel?.Loader) hlsConfig.loader = accel.Loader;
      accelRef.current = accel;
      const hls = new Hls(hlsConfig);
      hlsRef.current = hls;
      if (accel) accel.bind(hls);
      hls.loadSource(playUrl);
      hls.attachMedia(v);
      hls.on(Hls.Events.MANIFEST_PARSED, (_e, data) => {
        if (disposed) return;
        const lv = (data.levels || []).map((l, i) => ({
          index: i,
          height: l.height,
          bitrate: l.bitrate,
          name: l.height ? `${l.height}P` : `${Math.round((l.bitrate || 0) / 1000)}kbps`,
        }));
        setLevels(lv);
        tryPlay();
      });
      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (disposed || !data.fatal) return;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          try {
            hls.recoverMediaError();
            return;
          } catch {
            /* fallthrough */
          }
        }
        setMediaError(`视频流加载失败（${data.details || '网络错误'}）。可能是线路失效或网络不稳定。`);
      });
    } else {
      v.src = playUrl;
      v.load();
      const onReady = () => tryPlay();
      v.addEventListener('loadedmetadata', onReady, { once: true });
    }

    // apply volume / rate right away
    v.volume = swipeVolRef.current == null ? volume : swipeVolRef.current;
    v.muted = swipeVolRef.current == null ? muted : swipeVolRef.current === 0;
    v.playbackRate = rate;

    return () => {
      disposed = true;
      destroyHls();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playUrl, phase]);

  // apply volume / rate / hls level changes
  // 手势临时音量（swipeVol）只写进 video 元素，不写 VOL_KEY；退出播放器后回到默认音量
  useEffect(() => {
    const v = videoRef.current;
    const eff = swipeVol == null ? clamp(volume, 0, 1) : clamp(swipeVol, 0, 1);
    if (v) {
      v.volume = eff;
      v.muted = swipeVol == null ? muted : eff === 0;
    }
    if (swipeVol == null) {
      try {
        localStorage.setItem(VOL_KEY, JSON.stringify(volume));
      } catch { /* ignore */ }
    }
  }, [volume, muted, swipeVol]);

  // 切换影片（换一部片子）时，手势亮度/音量回到默认
  useEffect(() => {
    setBrightness(1);
    brightnessRef.current = 1;
    setSwipeVol(null);
    swipeVolRef.current = null;
    setSwipeHud(null);
  }, [siteKey, vodId]);

  // 切集 / 换片：重置片头片尾跳过状态
  useEffect(() => {
    skipDoneRef.current = { intro: false, outro: false };
    skipCueRef.current = null;
    setSkipCue(null);
    setSkipCueVisible(false);
    clearTimeout(skipCueTimerRef.current);
  }, [playUrl]);

  useEffect(() => () => {
    clearTimeout(swipeHudTimerRef.current);
    clearTimeout(skipCueTimerRef.current);
  }, []);

  useEffect(() => {
    const v = videoRef.current;
    if (v) v.playbackRate = rate;
    try {
      localStorage.setItem(RATE_KEY, JSON.stringify(rate));
    } catch { /* ignore */ }
  }, [rate]);

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  const clockText = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  useEffect(() => {
    try {
      localStorage.setItem(FF_RATE_KEY, JSON.stringify(ffRate));
    } catch { /* ignore */ }
  }, [ffRate]);

  useEffect(() => {
    if (hlsRef.current) hlsRef.current.currentLevel = level;
  }, [level]);

  // ---------------- rAF: smooth progress + mascot anchor ----------------
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const v = videoRef.current;
      const bar = barRef.current;
      if (!v || !bar) return;
      const W = bar.clientWidth;
      const H = bar.clientHeight;
      if (W < 10) return;
      const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
      let pct = dur ? clamp(v.currentTime / dur, 0, 1) : 0;
      if (scrubRef.current.active) pct = scrubRef.current.pct;
      // 进度条从胶片条最左端真实 0% 起算；菲林只在两端按自身半宽夹住，避免出画，不参与进度坐标
      const x = pct * W;
      if (playedRef.current) {
        playedRef.current.style.left = '0px';
        playedRef.current.style.width = `${x}px`;
      }
      if (headRef.current) headRef.current.style.left = `${clamp(x, 2.5, Math.max(2.5, W - 2.5))}px`;
      if (bufRef.current) {
        let b = 0;
        try {
          if (dur) {
            for (let i = 0; i < v.buffered.length; i++) {
              if (v.buffered.start(i) <= v.currentTime + 0.6) b = Math.max(b, v.buffered.end(i) / dur);
            }
          }
        } catch { /* ignore */ }
        bufRef.current.style.left = '0px';
        bufRef.current.style.width = `${clamp(b, 0, 1) * W}px`;
      }
      const rig = rigRef.current;
      const trackEl = bar.querySelector('.filmbar-track');
      const anchorY = trackEl ? trackEl.offsetTop + 1 : H - 24;
      // 与 rig.drawFrame 同一套公式估算精灵尺寸，两端只夹住菲林中心
      const availH = Math.max(24, anchorY + 4);
      const spriteSize = Math.min(availH / 0.96875, Math.max(60, W - 8), 102 * 2.4);
      const half = Math.min(W / 2, spriteSize / 2);
      const mx = clamp(x, half, Math.max(half, W - half));
      if (rig) {
        // 展开与待机共用同一条胶片进度条：菲林始终站在条上方；待机时胶片条向下收成贴底细条，菲林跟着落下去
        rig.setPos(mx, anchorY);
        rig.setSpeed(rateRef.current);
      }
      if (hitRef.current) hitRef.current.style.left = `${mx}px`;
      if (bubbleRef.current) bubbleRef.current.style.left = `${Math.min(W - 46, Math.max(46, mx))}px`;
      if (curTimeRef.current) {
        const shown = scrubRef.current.active ? scrubRef.current.pct * dur : v.currentTime || 0;
        curTimeRef.current.textContent = timecode(shown);
      }
      if (durRef.current) durRef.current.textContent = timecode(dur);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  // ---------------- history recording ----------------
  const recordNow = useCallback((force = false, posOverride) => {
    const v = videoRef.current;
    const d = detailRef.current;
    if (!v || !d || !siteKey || !vodId) return;
    const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
    if (!dur) return;
    const pos = posOverride != null ? posOverride : v.currentTime || 0;
    if (!force && Math.abs(pos - lastRecordRef.current) < 1.5) return;
    lastRecordRef.current = pos;
    const { lineIndex: li, epIndex: ei } = indexRef.current;
    const eps = d.lines?.[li]?.episodes || [];
    api.library
      .record({
        siteKey,
        siteName: d.siteName,
        vodId,
        name: d.vod_name,
        pic: d.vod_pic,
        lineIndex: li,
        epIndex: ei,
        epName: eps[ei]?.name || `第 ${ei + 1} 集`,
        position: pos,
        duration: dur,
      })
      .catch(() => {});
  }, [siteKey, vodId]);

  useEffect(() => {
    const t = setInterval(() => {
      if (playingRef.current) recordNow(false);
    }, 5000);
    return () => {
      clearInterval(t);
      recordNow(true);
      bumpLibrary();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordNow]);

  // ---------------- controls auto-hide ----------------
  // 仍在片头/片尾区间时，轻点画面可重新唤出跳过提示（停留约 4 秒再隐去）
  const revealSkipCue = useCallback(() => {
    if (!skipCueRef.current) return;
    setSkipCueVisible(true);
    clearTimeout(skipCueTimerRef.current);
    skipCueTimerRef.current = setTimeout(() => setSkipCueVisible(false), 4200);
  }, []);
  const wakeControls = useCallback(() => {
    if (lockedRef.current) return;
    setControlsOn(true);
    clearTimeout(idleTimerRef.current);
    idleTimerRef.current = setTimeout(() => {
      const v = videoRef.current;
      if (v && !v.paused && !scrubRef.current.active && !drawerRef.current && !lockedRef.current) setControlsOn(false);
    }, 3000);
  }, []);

  useEffect(() => {
    wakeControls();
    return () => clearTimeout(idleTimerRef.current);
  }, [wakeControls]);

  // ---------------- lock / cast ----------------
  const revealLockUi = useCallback(() => {
    setLockUiVisible(true);
    clearTimeout(lockUiTimerRef.current);
    lockUiTimerRef.current = setTimeout(() => setLockUiVisible(false), 1800);
  }, []);

  const lockScreen = useCallback(() => {
    // 解锁后的短暂防误触窗口内，不允许再次上锁
    if (Date.now() < lockGuardRef.current) return;
    clearTimeout(idleTimerRef.current);
    lockedAtRef.current = Date.now();
    lockedRef.current = true;
    setLocked(true);
    setMenu(null);
    setDrawer(null);
    setControlsOn(false);
    setLockUiVisible(true);
    clearTimeout(lockUiTimerRef.current);
    // 解锁按钮只短暂显示 1.8 秒后自动淡出，不再长期遮挡画面；轻点屏幕可随时重新唤出
    lockUiTimerRef.current = setTimeout(() => setLockUiVisible(false), 1800);
    toast('已锁定画面，轻点屏幕显示解锁按钮', 'info', 1800);
  }, [toast]);

  const unlockScreen = useCallback(() => {
    clearTimeout(lockUiTimerRef.current);
    clearTimeout(lockTriggerTimerRef.current);
    lockedRef.current = false;
    setLocked(false);
    setLockUiVisible(false);
    // 默认回到未锁定；同时短时间屏蔽左侧锁按钮，防止解锁这一下又被当成“锁定”点击
    lockGuardRef.current = Date.now() + 750;
    suppressClickRef.current = (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()) + 360;
    setLockTriggerSuppressed(true);
    lockTriggerTimerRef.current = setTimeout(() => setLockTriggerSuppressed(false), 750);
    wakeControls();
  }, [wakeControls]);

  // 切换影片 / 线路 / 集数时恢复默认未锁定，不把上一集的锁屏状态带到下一集
  useEffect(() => {
    clearTimeout(lockUiTimerRef.current);
    clearTimeout(lockTriggerTimerRef.current);
    lockGuardRef.current = 0;
    lockedRef.current = false;
    setLocked(false);
    setLockUiVisible(false);
    setLockTriggerSuppressed(false);
  }, [siteKey, vodId, lineIndex, epIndex]);

  const scanCast = useCallback(async () => {
    const seq = ++castScanSeq.current;
    setCastScanning(true);
    setCastError('');
    const res = await castDiscover({ timeout: 3500 });
    if (seq !== castScanSeq.current) return;
    setCastDevices(res.devices || []);
    setCastError(res.ok ? '' : res.error || '搜索投屏设备失败');
    setCastScanning(false);
  }, []);

  const openCast = useCallback(() => {
    setMenu(null);
    if (drawerRef.current === 'cast') {
      setDrawer(null);
      return;
    }
    setDrawer('cast');
    setCastError('');
    if (castOk) void scanCast();
  }, [castOk, scanCast]);

  const startCast = async (dev) => {
    if (!playUrl) {
      toast('还没换出可播放的地址，稍后再投屏', 'error');
      return;
    }
    const key = dev.id || dev.controlUrl || dev.name;
    setCastBusy(key);
    setCastError('');
    const epTitle = `${title}${episodes.length > 1 ? ` · ${epName}` : ''}`;
    const res = await castPlay({ device: dev, url: playUrl, title: epTitle });
    setCastBusy('');
    if (!res.ok) {
      setCastError(res.error || '投屏失败，电视没有响应');
      toast(`投屏失败：${res.error || '电视没有响应'}`, 'error');
      return;
    }
    lastCastUrlRef.current = playUrl;
    setCastDevice(dev);
    setDrawer(null);
    try {
      videoRef.current?.pause();
    } catch {
      /* ignore */
    }
    toast(`已投屏到 ${dev.name || '电视'}`, 'success');
    wakeControls();
  };

  const stopCast = async () => {
    const dev = castDeviceRef.current;
    if (!dev) return;
    lastCastUrlRef.current = '';
    setCastDevice(null);
    await castStop(dev);
    toast('已停止投屏', 'success');
    wakeControls();
  };

  // 投屏中切集 / 换线路：把新的播放地址重新推给电视，失败就提示
  useEffect(() => {
    const dev = castDeviceRef.current;
    if (!dev || !playUrl || phase !== 'ready') return;
    if (lastCastUrlRef.current === playUrl) return;
    lastCastUrlRef.current = playUrl;
    let alive = true;
    const epTitle = `${detailRef.current?.vod_name || route.query.name || '正在放映'}${episodes.length > 1 ? ` · ${epName}` : ''}`;
    castPlay({ device: dev, url: playUrl, title: epTitle }).then((res) => {
      if (alive && !res.ok) toast(`电视续播失败：${res.error || '没有响应'}`, 'error');
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playUrl, phase]);

  // 离开播放页：如果还在投屏，先通知电视停止
  useEffect(
    () => () => {
      castScanSeq.current += 1;
      const dev = castDeviceRef.current;
      if (dev) void castStop(dev);
    },
    []
  );

  // ---------------- video events ----------------
  const onLoadedMetadata = () => {
    const v = videoRef.current;
    if (!v) return;
    const rr = resumeRef.current;
    const { lineIndex: li, epIndex: ei } = indexRef.current;
    if (rr && !appliedResumeRef.current && rr.lineIndex === li && rr.epIndex === ei) {
      appliedResumeRef.current = true;
      const dur = Number.isFinite(v.duration) ? v.duration : 0;
      if (rr.position > 5 && (!dur || rr.position < dur - 8)) {
        try {
          v.currentTime = rr.position;
        } catch { /* ignore */ }
        say(`已从 ${timecode(rr.position)} 续播～`);
      }
    }
  };

  const onEnded = () => {
    const v = videoRef.current;
    setEnded(true);
    setPlaying(false);
    recordNow(true, v?.duration || 0);
    say('杀青啦！');
    rigRef.current?.react('spark');
    if (hasNext && autoNext) setCountdown(5);
  };

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v || phase !== 'ready') return;
    if (endedRef.current) {
      try {
        v.currentTime = 0;
      } catch { /* ignore */ }
      setEnded(false);
      setCountdown(null);
      v.play().catch(() => {});
      return;
    }
    if (v.paused) {
      v.play().catch(() => {});
    } else {
      v.pause();
      say('歇一会儿～');
    }
  }, [phase, say]);

  const seekTo = useCallback((t) => {
    const v = videoRef.current;
    if (!v) return;
    const dur = Number.isFinite(v.duration) ? v.duration : 0;
    if (!dur) return;
    v.currentTime = clamp(t, 0, dur - 0.2);
    try {
      v.play().catch(() => {});
    } catch { /* ignore */ }
  }, []);

  const goEp = useCallback((nextEp, nextLine) => {
    if (!detailRef.current) return;
    const li = nextLine != null ? nextLine : indexRef.current.lineIndex;
    const eps = detailRef.current.lines?.[li]?.episodes || [];
    if (!eps[nextEp]) return;
    recordNow(true);
    appliedResumeRef.current = true; // never auto-resume on manual episode switch
    lastRecordRef.current = 0;
    setCountdown(null);
    setEnded(false);
    setDrawer(null);
    setMenu(null);
    setMediaError('');
    if (li !== indexRef.current.lineIndex) setLineIndex(li);
    setEpIndex(nextEp);
  }, [recordNow]);

  // ---------------- 跳过片头 / 片尾 ----------------
  const hideSkipCue = useCallback(() => {
    clearTimeout(skipCueTimerRef.current);
    if (skipCueRef.current !== null) {
      skipCueRef.current = null;
      setSkipCue(null);
    }
    setSkipCueVisible(false);
  }, []);
  const showSkipCue = useCallback((kind) => {
    const prev = skipCueRef.current;
    skipCueRef.current = kind;
    setSkipCue(kind);
    if (prev !== kind) {
      setSkipCueVisible(true);
      clearTimeout(skipCueTimerRef.current);
      skipCueTimerRef.current = setTimeout(() => setSkipCueVisible(false), 4200);
    }
  }, []);

  const skipIntroNow = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    skipDoneRef.current.intro = true;
    try {
      v.currentTime = skipIntroSec;
      v.play().catch(() => {});
    } catch { /* ignore */ }
    hideSkipCue();
    toast(`已跳过片头 · ${timecode(skipIntroSec)}`, 'info');
    say('片头跳过，正片上桌～');
  }, [skipIntroSec, toast, say, hideSkipCue]);

  const skipOutroNow = useCallback(() => {
    const v = videoRef.current;
    skipDoneRef.current.outro = true;
    hideSkipCue();
    if (hasNext) {
      toast(`跳过片尾，播放 ${episodes[epIndex + 1]?.name || '下一集'}`, 'info');
      goEp(epIndex + 1);
      return;
    }
    if (v && Number.isFinite(v.duration) && v.duration > 0) {
      try {
        v.currentTime = Math.max(0, v.duration - 0.2);
      } catch { /* ignore */ }
      toast('已跳到片尾', 'info');
    }
  }, [hasNext, episodes, epIndex, goEp, toast, hideSkipCue]);

  const onTimeUpdate = () => {
    const v = videoRef.current;
    if (!v || phase !== 'ready' || endedRef.current) return;
    const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
    const t = v.currentTime || 0;
    if (!dur) return;
    const eligible = dur > skipIntroSec + skipOutroSec + 120; // 短片 / 预告不参与
    // 跳过片头只对动漫和电视剧生效；电影（含动画电影）不出现按钮、也不自动跳片头
    const typeBucket = bucketOfTypeName(detail?.type_name || '');
    const typeKnown = Boolean(detail?.type_name) && typeBucket !== '其他';
    const introKindOk = typeBucket === '动漫' || typeBucket === '电视剧' || (!typeKnown && episodes.length > 1);
    const introHit = skipIntroOn && skipIntroSec > 0 && eligible && introKindOk && t < skipIntroSec - 0.5;
    const outroHit = skipOutroOn && skipOutroSec > 0 && eligible && t >= dur - skipOutroSec && t < dur - 0.6;
    if (introHit) {
      if (skipDoneRef.current.intro) {
        hideSkipCue();
        return;
      }
      if (skipAuto && !skipDoneRef.current.intro) {
        skipDoneRef.current.intro = true;
        try {
          v.currentTime = skipIntroSec;
        } catch { /* ignore */ }
        toast(`已跳过片头 · ${timecode(skipIntroSec)}`, 'info');
        say('片头跳过，正片上桌～');
        hideSkipCue();
        return;
      }
      showSkipCue('intro');
      return;
    }
    if (outroHit) {
      if (skipDoneRef.current.outro) {
        hideSkipCue();
        return;
      }
      if (skipAuto && episodes.length > 1 && !skipDoneRef.current.outro && hasNext) {
        skipDoneRef.current.outro = true;
        hideSkipCue();
        toast(`已跳过片尾，播放 ${episodes[epIndex + 1]?.name || '下一集'}`, 'info');
        goEp(epIndex + 1);
        return;
      }
      showSkipCue('outro');
      return;
    }
    if (skipCueRef.current !== null) hideSkipCue();
  };
  const onTimeUpdateRef = useRef(onTimeUpdate);
  onTimeUpdateRef.current = onTimeUpdate;

  // 监听 timeupdate（通过 ref 取最新闭包，避免反复解绑）
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const handler = () => onTimeUpdateRef.current?.();
    v.addEventListener('timeupdate', handler);
    return () => v.removeEventListener('timeupdate', handler);
  }, [playUrl]);

  // auto-next countdown
  useEffect(() => {
    if (countdown == null) return;
    if (countdown <= 0) {
      setCountdown(null);
      if (hasNext) goEp(epIndex + 1);
      return;
    }
    const t = setTimeout(() => setCountdown((c) => (c == null ? null : c - 1)), 1000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [countdown]);

  // ---------------- keyboard ----------------
  useEffect(() => {
    const onKey = (e) => {
      const tag = document.activeElement?.tagName || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const k = e.key;
      // 锁屏时屏蔽所有快捷键，只留 Esc 解锁
      if (lockedRef.current) {
        if (k === 'Escape') {
          e.preventDefault();
          unlockScreen();
        }
        return;
      }
      wakeControls();
      if (k === ' ' || k === 'k' || k === 'K') {
        e.preventDefault();
        togglePlay();
      } else if (k === 'ArrowLeft') {
        e.preventDefault();
        seekTo((videoRef.current?.currentTime || 0) - 10);
      } else if (k === 'ArrowRight') {
        e.preventDefault();
        seekTo((videoRef.current?.currentTime || 0) + 10);
      } else if (k === 'j' || k === 'J') {
        seekTo((videoRef.current?.currentTime || 0) - 30);
      } else if (k === 'l' || k === 'L') {
        seekTo((videoRef.current?.currentTime || 0) + 30);
      } else if (k === 'ArrowUp') {
        e.preventDefault();
        setVolume((v) => clamp(v + 0.05, 0, 1));
        setMuted(false);
      } else if (k === 'ArrowDown') {
        e.preventDefault();
        setVolume((v) => clamp(v - 0.05, 0, 1));
      } else if (k === 'm' || k === 'M') {
        setMuted((m) => !m);
      } else if (k === 'f' || k === 'F') {
        toggleFullscreen();
      } else if (k === 'n' || k === 'N') {
        if (hasNext) goEp(epIndex + 1);
      } else if (k === 'p' || k === 'P') {
        if (hasPrev) goEp(epIndex - 1);
      } else if (k === 'Escape') {
        if (menu) setMenu(null);
        else if (drawer) setDrawer(null);
        else if (isFs) {
          if (isFullscreen()) void exitFullscreen();
          else smartBack();
        } else smartBack();
      } else if (k === '?' || k === 'h' || k === 'H') {
        setDrawer((d) => (d === 'keys' ? null : 'keys'));
      } else if (k === 'c' || k === 'C') {
        openCast();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [togglePlay, seekTo, hasNext, hasPrev, epIndex, goEp, menu, drawer, isFs, siteKey, vodId, wakeControls, unlockScreen, openCast]);

  // ---------------- fullscreen ----------------
  // 手机壳里走原生 FullscreenPlugin（锁横屏 + 隐藏状态栏和导航栏），桌面走 DOM Fullscreen API
  const toggleFullscreen = useCallback(() => {
    void toggleFs(playerRef.current, { landscape: true });
  }, []);
  useEffect(() => {
    setIsFs(isFullscreen());
    return onFullscreenChange((active) => setIsFs(Boolean(active)));
  }, []);
  // 离开播放页时如果还在全屏，先把方向和系统栏恢复回来
  useEffect(
    () => () => {
      if (isFullscreen()) void exitFullscreen();
    },
    []
  );

  // ---------------- progress bar pointer ----------------
  const pctFromEvent = (e) => {
    const bar = barRef.current;
    if (!bar) return 0;
    const rect = bar.getBoundingClientRect();
    return clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
  };
  const updateTip = (pct, show) => {
    const tip = tipRef.current;
    const bar = barRef.current;
    if (!tip || !bar) return;
    if (!show) {
      tip.style.opacity = '0';
      return;
    }
    const v = videoRef.current;
    const dur = Number.isFinite(v?.duration) ? v.duration : 0;
    const W = bar.clientWidth;
    tip.style.opacity = '1';
    tip.style.left = `${clamp(pct * W, 38, Math.max(38, W - 38))}px`;
    tip.textContent = `${timecode(pct * dur)} · ${Math.round(pct * 100)}%`;
  };
  const perfNow = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
  // 目标时间与“真正呈现出来的帧”允许的最大偏差（约 3 帧）。
  // 关键：必须用 rVFC 的 metadata.mediaTime 判断，不能用 video.currentTime——
  // 设置 currentTime 后它会立刻变成目标值，但画面往往还是上一帧，导致预览错帧。
  const FRAME_TOL = 0.14;
  const frameMatchesTarget = (frameTime, target) =>
    frameTime >= 0 && target >= 0 && Math.abs(frameTime - target) <= FRAME_TOL;
  // 从当前播放器抽帧（同一路视频正在实时 seek，所以缩略图就是目标时间点的真实画面，烧录字幕也会一并带上）
  const captureScrubFrame = () => {
    const v = videoRef.current;
    if (!v || !v.videoWidth || !v.videoHeight || v.readyState < 2) return false;
    try {
      const c = scrubCanvasRef.current || (scrubCanvasRef.current = document.createElement('canvas'));
      const w = 320;
      const h = Math.max(1, Math.round((w * v.videoHeight) / v.videoWidth));
      if (c.width !== w || c.height !== h) {
        c.width = w;
        c.height = h;
      }
      const ctx = c.getContext('2d');
      if (!ctx) return false;
      ctx.drawImage(v, 0, 0, w, h);
      const url = c.toDataURL('image/jpeg', 0.72);
      // 同一帧不重复 setState（拖动中会从 rVFC / 兜底轮询多处补抓）
      if (url === scrubLastUrlRef.current) return true;
      scrubLastUrlRef.current = url;
      if (scrubRef.current.active) setScrubThumb(url);
      return true;
    } catch { /* 跨域视频无法抽帧时保留时间预览卡即可 */ return false; }
  };
  const readActiveSubtitle = () => {
    const v = videoRef.current;
    if (!v) return '';
    try {
      const tracks = v.textTracks;
      for (let i = 0; i < tracks.length; i++) {
        const tr = tracks[i];
        if (tr.mode !== 'showing' && tr.mode !== 'hidden') continue;
        const cues = tr.activeCues;
        if (!cues || !cues.length) continue;
        const txt = Array.from(cues)
          .map((c) => String(c.text || '').replace(/<[^>]*>/g, '').trim())
          .filter(Boolean)
          .join(' ');
        if (txt) return txt;
      }
    } catch { /* ignore */ }
    return '';
  };
  const markScrubReady = () => {
    const target = scrubTargetRef.current;
    if (scrubReadyRef.current || !frameMatchesTarget(scrubFrameTimeRef.current, target)) return;
    scrubReadyRef.current = true;
    setScrubFrameReady(true);
  };
  // 只有“真实呈现帧的媒体时间”命中当前手指目标时才更新预览并摘掉“对帧中”；
  // 拖动过程中旧 seek 迟到的帧会被直接丢弃，不再出现时间标签是 20:51、画面却是旧帧的情况。
  const commitScrubFrame = (frameTime) => {
    if (!scrubRef.current.active || !frameMatchesTarget(frameTime, scrubTargetRef.current)) return false;
    if (!captureScrubFrame()) return false;
    scrubFrameTimeRef.current = frameTime;
    setScrubSub(readActiveSubtitle());
    markScrubReady();
    return true;
  };
  const clearScrubFallback = () => {
    clearTimeout(scrubFallbackRef.current);
    scrubFallbackRef.current = 0;
  };
  const armScrubFallback = (wait = 140) => {
    clearScrubFallback();
    if (!scrubRef.current.active) return;
    scrubFallbackRef.current = setTimeout(() => {
      scrubFallbackRef.current = 0;
      if (!scrubRef.current.active) return;
      const v = videoRef.current;
      if (!v || v.seeking || v.readyState < 2) return;
      const target = scrubTargetRef.current;
      if (target < 0 || scrubReadyRef.current) return;
      if (Math.abs((v.currentTime || 0) - target) > FRAME_TOL) return;
      // rVFC 不可用或回调丢失时的兜底：等 seeked 后画面已经真正绘制完成再抽帧
      if (frameMatchesTarget(scrubFrameTimeRef.current, target)) {
        markScrubReady();
        return;
      }
      if (captureScrubFrame()) {
        scrubFrameTimeRef.current = v.currentTime || target;
        setScrubSub(readActiveSubtitle());
        markScrubReady();
      }
    }, wait);
  };
  const stopScrubWatchers = () => {
    clearInterval(scrubPollRef.current);
    scrubPollRef.current = 0;
    clearScrubFallback();
    const v = videoRef.current;
    if (v && scrubRvfcRef.current != null) {
      try {
        v.cancelVideoFrameCallback?.(scrubRvfcRef.current);
      } catch { /* ignore */ }
    }
    scrubRvfcRef.current = null;
  };
  // 拖动对帧：rVFC 在“新画面真正呈现”时回调，带入该帧的 mediaTime；
  // 再配合低频轮询兜底 Android WebView 丢失 seeked/rVFC 的情况。
  const startScrubWatchers = () => {
    stopScrubWatchers();
    const v0 = videoRef.current;
    if (!v0) return;
    const onFrame = (_now, meta) => {
      scrubRvfcRef.current = null;
      if (!scrubRef.current.active) return;
      const v = videoRef.current;
      if (!v) return;
      const mt = meta && Number.isFinite(meta.mediaTime) ? meta.mediaTime : null;
      // 和当前手指目标对不上就丢弃：这是旧 seek 迟到的画面
      if (mt != null) commitScrubFrame(mt);
      if (scrubRef.current.active && v.requestVideoFrameCallback) {
        try {
          scrubRvfcRef.current = v.requestVideoFrameCallback(onFrame);
        } catch { /* ignore */ }
      }
    };
    if (v0.requestVideoFrameCallback) {
      try {
        scrubRvfcRef.current = v0.requestVideoFrameCallback(onFrame);
      } catch { /* ignore */ }
    }
    scrubPollRef.current = setInterval(() => {
      if (!scrubRef.current.active) return;
      const v = videoRef.current;
      if (!v) return;
      const target = scrubTargetRef.current;
      if (v.seeking) return;
      if (scrubBusyRef.current) {
        // seeking 已结束但 seeked 事件没到：按完成处理，给画面一点绘制时间再兜底抽帧
        scrubBusyRef.current = false;
        clearTimeout(scrubSafetyRef.current);
        scrubSafetyRef.current = 0;
        armScrubFallback(120);
      }
      if (!scrubBusyRef.current && target >= 0) {
        if (scrubPendingRef.current) {
          issueScrubSeek();
        } else if (!scrubReadyRef.current && Math.abs((v.currentTime || 0) - target) <= FRAME_TOL) {
          // 目标已到位但 rVFC 还没回调：稍等画面落稳再兜底，不立即抽旧帧
          if (!scrubFallbackRef.current) armScrubFallback(140);
        }
      }
    }, 140);
  };
  // forceRetarget=true：手指停住/换目标时，放弃旧目标，立刻追最新位置（避免被慢 HLS seek 堵死）
  const scheduleScrubSeek = (wait = 0, forceRetarget = false) => {
    clearTimeout(scrubSeekTimerRef.current);
    scrubSeekTimerRef.current = 0;
    if (!scrubRef.current.active) return;
    if (wait <= 0) {
      issueScrubSeek(forceRetarget);
      return;
    }
    scrubSeekTimerRef.current = setTimeout(() => {
      scrubSeekTimerRef.current = 0;
      if (!scrubRef.current.active) return;
      if (scrubPendingRef.current) issueScrubSeek(forceRetarget);
    }, wait);
  };
  // 真正发出一次 seek：正常情况下同一时刻只保留一个在途请求；
  // 只有在目标明显变化且明确要求 retarget 时，才覆盖当前 currentTime 追最新目标。
  const issueScrubSeek = (forceRetarget = false) => {
    const v = videoRef.current;
    if (!v || !scrubRef.current.active || !Number.isFinite(v.duration)) return;
    const dur = v.duration;
    const target = clamp(scrubRef.current.pct * dur, 0, Math.max(0, dur - 0.08));
    const inFlightTarget = scrubSeekTargetRef.current;
    const sameTarget = inFlightTarget >= 0 && Math.abs(inFlightTarget - target) <= 0.35;
    if (v.seeking || scrubBusyRef.current) {
      if (!(forceRetarget && !sameTarget)) {
        scrubPendingRef.current = true;
        return;
      }
      // 覆盖旧目标：允许在当前 seeking 中改 currentTime，HLS.js 会中止旧分片改拉新位置
    }
    scrubPendingRef.current = false;
    const now = Date.now();
    lastScrubSeekRef.current = now;
    clearTimeout(scrubSafetyRef.current);
    scrubSafetyRef.current = 0;
    clearScrubFallback();
    // 目标就是当前已落稳的那一帧：不用等 seeked，直接校验/抽帧
    if (!v.seeking && Math.abs((v.currentTime || 0) - target) < 0.1 && v.readyState >= 2) {
      scrubSeekTargetRef.current = target;
      if (!commitScrubFrame(target)) {
        armScrubFallback(80);
      }
      return;
    }
    scrubSeekTargetRef.current = target;
    scrubBusyRef.current = true;
    const guard = () => {
      scrubSafetyRef.current = 0;
      if (!scrubRef.current.active) return;
      const vv = videoRef.current;
      if (!vv) {
        scrubBusyRef.current = false;
        return;
      }
      if (vv.seeking) {
        // HLS 还在换帧：继续耐心等它解码完，不在这里反复重设 currentTime
        scrubSafetyRef.current = setTimeout(guard, 800);
        return;
      }
      // WebView 偶发丢失 seeked：seeking 已结束就按完成处理
      scrubBusyRef.current = false;
      armScrubFallback(120);
      if (scrubPendingRef.current) scheduleScrubSeek(0, true);
    };
    scrubSafetyRef.current = setTimeout(guard, 1400);
    try {
      v.currentTime = target;
    } catch {
      scrubBusyRef.current = false;
      clearTimeout(scrubSafetyRef.current);
      scrubSafetyRef.current = 0;
    }
  };
  const scrubTo = (pct, force = false) => {
    const v = videoRef.current;
    if (!v || !Number.isFinite(v.duration)) return;
    const dur = v.duration;
    const t = clamp(pct * dur, 0, Math.max(0, dur - 0.08));
    scrubRef.current.pct = pct;
    scrubTargetRef.current = t;
    setScrubInfo({ pct, t, dur });
    // 当前缩略图已经对不上新目标时立刻撤掉，宁可显示“正在抓取这一帧…”也不展示错帧。
    // 若新目标仍在当前已呈现帧的容差内（同一帧），保持预览不闪。
    if (!frameMatchesTarget(scrubFrameTimeRef.current, t)) {
      scrubReadyRef.current = false;
      setScrubFrameReady(false);
      scrubFrameTimeRef.current = -1;
      scrubLastUrlRef.current = '';
      setScrubThumb('');
      setScrubSub('');
      clearScrubFallback();
    }
    updateTip(pct, true);
    scrubPendingRef.current = true;
    // 拖动时马上通知加速器预取目标时间对应的 ts 分片，手指停住后能更快拿到目标帧
    try {
      accelRef.current?.warmAt?.(t);
    } catch { /* ignore */ }
    const now = Date.now();
    if (force) {
      clearTimeout(scrubSeekTimerRef.current);
      scrubSeekTimerRef.current = 0;
      scrubBusyRef.current = false;
      // 起手永远优先当前手指位置，不被上一步残留的 seek 拖住
      issueScrubSeek(true);
      return;
    }
    // 上一次 seek 还在路上：先合并；若手指在 140ms 内没再动，就放弃旧目标改追这一帧
    if (scrubBusyRef.current || v.seeking) {
      scheduleScrubSeek(140, true);
      return;
    }
    // 拖动过程中约每 70ms 追一次目标帧，不再等手指停下
    const wait = Math.max(0, 70 - (now - lastScrubSeekRef.current));
    scheduleScrubSeek(wait, false);
  };
  const beginScrubAt = (pct) => {
    const v = videoRef.current;
    if (!v || !Number.isFinite(v.duration)) return;
    wakeControls();
    clearTimeout(scrubSeekTimerRef.current);
    scrubSeekTimerRef.current = 0;
    clearTimeout(scrubSafetyRef.current);
    scrubSafetyRef.current = 0;
    clearScrubFallback();
    scrubBusyRef.current = false;
    scrubPendingRef.current = false;
    scrubSeekTargetRef.current = -1;
    scrubReadyRef.current = false;
    scrubFrameTimeRef.current = -1;
    if (!scrubRef.current.active) {
      scrubWasPlayingRef.current = !v.paused && !v.ended;
      // 不再拿当前画面垫底：旧画面和目标时间对不上，预览卡在目标帧到达前保持加载态
      scrubLastUrlRef.current = '';
      setScrubThumb('');
      setScrubSub('');
      setScrubFrameReady(false);
      if (!v.paused) {
        try {
          v.pause();
        } catch { /* ignore */ }
      }
    }
    scrubRef.current = { active: true, pct };
    setScrubbing(true);
    scrubTo(pct, true);
    startScrubWatchers();
    rigRef.current?.react('hop', 0.5);
  };
  const stopScrubState = () => {
    clearTimeout(scrubSeekTimerRef.current);
    scrubSeekTimerRef.current = 0;
    clearTimeout(scrubSafetyRef.current);
    scrubSafetyRef.current = 0;
    stopScrubWatchers();
    scrubBusyRef.current = false;
    scrubPendingRef.current = false;
    scrubSeekTargetRef.current = -1;
    scrubTargetRef.current = -1;
    scrubReadyRef.current = false;
    scrubFrameTimeRef.current = -1;
    scrubLastUrlRef.current = '';
    scrubRef.current.active = false;
    setScrubbing(false);
    setScrubInfo(null);
    setScrubThumb('');
    setScrubFrameReady(false);
    setScrubSub('');
    updateTip(0, false);
  };
  const endScrub = (pct, commitSeek) => {
    const wasActive = scrubRef.current.active;
    stopScrubState();
    const v = videoRef.current;
    if (v && Number.isFinite(v.duration)) {
      if (commitSeek) {
        const target = clamp(pct * v.duration, 0, v.duration - 0.1);
        try {
          accelRef.current?.warmAt?.(target);
        } catch { /* ignore */ }
        try {
          v.currentTime = target;
        } catch { /* ignore */ }
        recordNow(true, target);
      }
      if (wasActive && scrubWasPlayingRef.current && !endedRef.current && phase === 'ready') {
        try {
          const pr = v.play();
          if (pr?.catch) pr.catch(() => {});
        } catch { /* ignore */ }
      }
    }
    if (wasActive) suppressClickRef.current = perfNow() + 320;
    wakeControls();
  };
  const cancelScrub = (resume = false) => {
    if (!scrubRef.current.active) return;
    stopScrubState();
    const v = videoRef.current;
    if (resume && v && scrubWasPlayingRef.current && v.paused && !endedRef.current) {
      try {
        const pr = v.play();
        if (pr?.catch) pr.catch(() => {});
      } catch { /* ignore */ }
    }
  };
  const onVideoSeeked = () => {
    const v = videoRef.current;
    if (!v) return;
    scrubBusyRef.current = false;
    clearTimeout(scrubSafetyRef.current);
    scrubSafetyRef.current = 0;
    if (!scrubRef.current.active) return;
    // seeked 时画面可能还没真正刷新，不在这里直接抓帧标 ready；
    // 优先等 rVFC 的 mediaTime 命中目标，rVFC 丢失时才由兜底定时器抽帧。
    armScrubFallback(150);
    if (scrubPendingRef.current) {
      const wait = Math.max(0, 45 - (Date.now() - lastScrubSeekRef.current));
      scheduleScrubSeek(wait);
    }
  };
  const detachBarWindow = () => {
    if (barWinCleanupRef.current) {
      barWinCleanupRef.current();
      barWinCleanupRef.current = null;
    }
  };
  // Android WebView 里指针捕获在布局变化（待机条展开）后偶尔会失效；拖动期间额外挂 window 监听兜底
  const attachBarWindow = (pointerId) => {
    detachBarWindow();
    const onMove = (ev) => {
      if (!barPressRef.current.active || barPressRef.current.id !== pointerId || ev.pointerId !== pointerId) return;
      onBarMove(ev);
    };
    const onUp = (ev) => {
      if (!barPressRef.current.active || barPressRef.current.id !== pointerId || ev.pointerId !== pointerId) return;
      detachBarWindow();
      onBarUp(ev);
    };
    const onCancel = (ev) => {
      if (!barPressRef.current.active || barPressRef.current.id !== pointerId || ev.pointerId !== pointerId) return;
      detachBarWindow();
      onBarCancel(ev);
    };
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    barWinCleanupRef.current = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
    };
  };
  const onBarDown = (e) => {
    const v = videoRef.current;
    if (!v || phase !== 'ready' || !Number.isFinite(v.duration)) return;
    if (lockedRef.current || drawerRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    // 快进中或刚松手：胶片条一律不接管，避免把进度条拖走
    if (ffRef.current.active || perfNow() < ffGuardRef.current) return;
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch { /* ignore */ }
    const pct = pctFromEvent(e);
    const press = barPressRef.current;
    if (press.timer) clearTimeout(press.timer);
    press.active = true;
    press.ff = false;
    press.moved = false;
    press.canceled = false;
    press.id = e.pointerId;
    press.startX = e.clientX;
    press.startY = e.clientY;
    press.pct = pct;
    press.timer = 0;
    attachBarWindow(e.pointerId);
    if (e.pointerType === 'mouse') {
      press.moved = true;
      beginScrubAt(pct);
      return;
    }
    // 触摸：按住不松手约 0.9 秒才进入拖动对帧状态；在此之前轻滑/轻点松手只做直接定位，不弹预览卡
    const pid = e.pointerId;
    press.timer = setTimeout(() => {
      press.timer = 0;
      if (!press.active || press.canceled || press.id !== pid) return;
      if (ffRef.current.active) return;
      const v = videoRef.current;
      if (!v || !Number.isFinite(v.duration) || phase !== 'ready') return;
      press.moved = true;
      beginScrubAt(clamp(press.pct, 0, 1));
    }, SCRUB_HOLD_MS);
  };
  const onBarMove = (e) => {
    const press = barPressRef.current;
    // 快进期间（从画面长按起手）完全忽略移动，绝不改进度条
    if (ffRef.current.active || press.ff) {
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (e.pointerType === 'mouse' && (!press.active || press.id !== e.pointerId)) {
      if (!scrubRef.current.active) updateTip(pctFromEvent(e), true);
      return;
    }
    if (!press.active || press.id !== e.pointerId) {
      if (!scrubRef.current.active && e.pointerType === 'mouse') updateTip(pctFromEvent(e), true);
      return;
    }
    if (e.cancelable) e.preventDefault();
    e.stopPropagation();
    if (press.canceled) return;
    const pct = pctFromEvent(e);
    if (!press.moved) {
      const dx = e.clientX - press.startX;
      const dy = e.clientY - press.startY;
      // 明显是上下滑（亮度/音量方向）就不抢进度条
      if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx) * 1.4) {
        if (press.timer) clearTimeout(press.timer);
        press.timer = 0;
        press.moved = true;
        press.canceled = true;
        return;
      }
      // 触摸未长按到点：只记录最新落点，不进入对帧、不暂停；松手后直接定位
      press.pct = pct;
      return;
    }
    scrubTo(pct, false);
  };
  const finishBarPress = () => {
    detachBarWindow();
    const press = barPressRef.current;
    if (press.timer) clearTimeout(press.timer);
    press.timer = 0;
    press.active = false;
    press.moved = false;
    press.ff = false;
    press.canceled = false;
    press.id = -1;
  };
  const onBarUp = (e) => {
    const press = barPressRef.current;
    if (ffRef.current.active || press.ff) {
      if (e?.cancelable) e.preventDefault();
      e?.stopPropagation?.();
      const wasFF = press.ff && ffRef.current.active;
      finishBarPress();
      if (wasFF) stopFastForward();
      ffGuardRef.current = Math.max(ffGuardRef.current, perfNow() + 420);
      suppressClickRef.current = perfNow() + 560;
      wakeControls();
      return;
    }
    if (!press.active || (e && press.id !== e.pointerId)) return;
    if (press.canceled) {
      finishBarPress();
      suppressClickRef.current = perfNow() + 280;
      return;
    }
    const pct = e ? pctFromEvent(e) : press.pct;
    const wasDragging = press.moved || scrubRef.current.active;
    finishBarPress();
    if (e?.cancelable) e.preventDefault();
    if (wasDragging && scrubRef.current.active) {
      endScrub(pct, true);
    } else {
      // 轻点胶片条：直接跳到目标位置，不暂停、不闪预览卡
      const v = videoRef.current;
      if (v && Number.isFinite(v.duration)) {
        const target = clamp(pct * v.duration, 0, v.duration - 0.1);
        try {
          accelRef.current?.warmAt?.(target);
        } catch { /* ignore */ }
        try {
          v.currentTime = target;
        } catch { /* ignore */ }
        recordNow(true, target);
        suppressClickRef.current = perfNow() + 280;
        wakeControls();
      }
    }
  };
  const onBarCancel = (e) => {
    const press = barPressRef.current;
    const wasFF = press.ff && ffRef.current.active;
    finishBarPress();
    if (wasFF) stopFastForward();
    if (scrubRef.current.active) endScrub(scrubRef.current.pct, false);
    ffGuardRef.current = Math.max(ffGuardRef.current, perfNow() + 420);
    e?.preventDefault?.();
  };
  const onBarLeave = () => {
    if (!barPressRef.current.active && !scrubRef.current.active) updateTip(0, false);
  };

  const pokeMascot = () => {
    rigRef.current?.react(Math.random() < 0.5 ? 'wave' : 'hop');
    say(FEILIN_LINES[Math.floor(Math.random() * FEILIN_LINES.length)]);
  };

  // ---------------- derived UI state ----------------
  const mood = useMemo(() => {
    if (phase === 'boot' || phase === 'resolving') return 'buffer';
    if (ended) return 'end';
    if (scrubbing) return 'scrub';
    if (waiting || starting) return 'buffer';
    if (playing) return 'run';
    return 'idle';
  }, [phase, ended, scrubbing, waiting, starting, playing]);

  // 点一下画面：把胶片进度条切成待机（收起）状态；待机时再点一下唤醒。
  // 双击画面（鼠标双击 / 手机双击）：播放 / 暂停。全屏由按钮、F 键负责。
  // 锁屏后画面点击完全忽略。
  const lastStageTapRef = useRef(0);
  const stageTapTimerRef = useRef(0);
  useEffect(() => () => clearTimeout(stageTapTimerRef.current), []);

  // ---------------- 手机手势：左半屏上下滑 = 亮度，右半屏上下滑 = 音量，长按屏幕 = 2 倍速快进 ----------------
  const showSwipeHud = (hud) => {
    setSwipeHud(hud);
    clearTimeout(swipeHudTimerRef.current);
    swipeHudTimerRef.current = setTimeout(() => setSwipeHud(null), 1200);
  };
  const startFastForward = () => {
    const v = videoRef.current;
    if (!v || phase !== 'ready' || v.paused || endedRef.current || ffRef.current.active) return false;
    ffRef.current.active = true;
    if (scrubRef.current.active) cancelScrub(false);
    ffRef.current.prevRate = v.playbackRate || rate;
    ffRef.current.rate = ffRateRef.current;
    ffRef.current.startAt = Date.now();
    try {
      v.playbackRate = ffRef.current.rate;
    } catch { /* ignore */ }
    setFfActive(true);
    try {
      navigator.vibrate?.(14);
    } catch { /* ignore */ }
    return true;
  };
  const stopFastForward = () => {
    const ff = ffRef.current;
    if (!ff.active) return;
    ff.active = false;
    if (barPressRef.current.ff) finishBarPress();
    // 松手后的极短防误触窗口：同一抬手不能再把胶片条拖走
    ffGuardRef.current = perfNow() + 420;
    const v = videoRef.current;
    if (v) {
      try {
        v.playbackRate = rateRef.current;
      } catch { /* ignore */ }
    }
    setFfActive(false);
  };
  const onPlayerPointerDown = (e) => {
    if (e.pointerType !== 'touch') return;
    if (lockedRef.current || drawerRef.current) return;
    if (ffRef.current.active || barPressRef.current.ff || perfNow() < ffGuardRef.current) return;
    if (e.target.closest('button, input, .player-controls, .player-deck, .player-top, .player-drawer, .player-overlay, .cast-panel')) return;
    if (!e.target.closest('.player-stage')) return;
    const g = gestureRef.current;
    if (g.active) return;
    const side = e.clientX < window.innerWidth / 2 ? 'bright' : 'volume';
    g.active = true;
    g.id = e.pointerId;
    g.side = side;
    g.startX = e.clientX;
    g.startY = e.clientY;
    g.moved = false;
    g.axis = '';
    g.ff = false;
    g.startVal = side === 'bright' ? brightnessRef.current : effectiveVolumeRef.current;
    g.scrubStartX = e.clientX;
    g.yStartY = e.clientY;
    try {
      playerRef.current?.setPointerCapture(e.pointerId);
    } catch { /* ignore */ }
    // 只有播放中才挂长按快进；暂停时按住不动不再抢走手势。
    // 650ms 内只要手指移动超过 4px 就取消快进，交给亮度/音量/进度拖动。
    clearTimeout(ffRef.current.timer);
    const v = videoRef.current;
    if (v && !v.paused && !v.ended && phase === 'ready') {
      ffRef.current.timer = setTimeout(() => {
        const cur = gestureRef.current;
        if (!cur.active || cur.id !== e.pointerId || cur.moved || cur.axis) return;
        if (!startFastForward()) return;
        cur.ff = true;
      }, FF_DELAY);
    }
  };
  const onPlayerPointerMoveTouch = (e) => {
    const g = gestureRef.current;
    if (!g.active || e.pointerId !== g.id) return;
    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);
    // 只要有明确移动就取消长按快进计时，避免慢起手上下滑变成误触快进
    if (absX > 4 || absY > 4) clearTimeout(ffRef.current.timer);
    if (g.ff) {
      // 快进中忽略手指轻微移动，并吞掉默认行为，绝不触发进度条拖动
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (!g.axis) {
      // 方向未锁定：先留 8px/14px 死区，斜向时不急着判成横向，避免把亮度/音量手势吞掉
      if (absX < 14 && absY < 12) {
        if (absX > 8 || absY > 8) g.moved = true;
        return;
      }
      // 横向滑动（任意状态下都可用，包括待机细条时）：方向优势要足够明显，才锁到进度拖动
      if (absX >= 14 && absX > absY * 1.35) {
        const v = videoRef.current;
        if (v && Number.isFinite(v.duration) && v.duration > 0 && phase === 'ready') {
          const base = clamp((v.currentTime || 0) / v.duration, 0, 1);
          g.axis = 'scrub';
          g.moved = true;
          g.scrubBase = base;
          g.scrubStartX = e.clientX; // 从锁定的这一刻起算，不把起手死区算成进度跳变
          g.scrubSpan = Math.max(240, window.innerWidth * 0.86);
          setMenu(null);
          beginScrubAt(base);
        } else {
          g.axis = 'none';
          g.moved = true;
        }
        return;
      }
      // 上下滑：锁定亮度/音量，并从锁定点起算位移，避免一触发就跳一大截
      if (absY >= 12 && absY > absX * 1.1) {
        g.axis = 'y';
        g.moved = true;
        g.yStartY = e.clientY;
        setMenu(null);
      } else {
        if (absX > 10 || absY > 10) g.moved = true;
        return;
      }
    }
    if (g.axis === 'scrub') {
      if (e.cancelable) e.preventDefault();
      if (!scrubRef.current.active) return;
      const dxs = e.clientX - g.scrubStartX;
      scrubTo(clamp(g.scrubBase + dxs / g.scrubSpan, 0, 1), false);
      return;
    }
    if (g.axis !== 'y') return;
    if (e.cancelable) e.preventDefault();
    const span = Math.max(220, window.innerHeight * 0.72);
    const delta = -(e.clientY - g.yStartY) / span; // 向上滑为正
    if (g.side === 'bright') {
      const val = clamp(g.startVal + delta * 0.95, BRIGHT_MIN, BRIGHT_MAX);
      brightnessRef.current = val;
      setBrightness(val);
      showSwipeHud({ kind: 'bright', pct: Math.round(val * 100) });
    } else {
      const val = clamp(g.startVal + delta, 0, 1);
      swipeVolRef.current = val;
      setSwipeVol(val);
      const v = videoRef.current;
      if (v) {
        v.volume = val;
        v.muted = val === 0;
      }
      showSwipeHud({ kind: 'volume', pct: Math.round(val * 100), muted: val === 0 });
    }
  };
  const onPlayerPointerUp = (e, canceled = false) => {
    const g = gestureRef.current;
    if (!g.active || (e && e.pointerId !== g.id)) return;
    clearTimeout(ffRef.current.timer);
    const wasFF = g.ff;
    const wasScrub = g.axis === 'scrub' && scrubRef.current.active;
    g.ff = false;
    g.active = false;
    g.axis = '';
    try {
      if (e) playerRef.current?.releasePointerCapture(e.pointerId);
    } catch { /* ignore */ }
    if (wasFF) {
      stopFastForward();
      suppressClickRef.current = perfNow() + 560;
      ffGuardRef.current = Math.max(ffGuardRef.current, perfNow() + 420);
      return;
    }
    if (wasScrub) {
      // 屏幕横滑松手：提交最终位置并恢复播放（由 endScrub 处理）
      const pct = scrubRef.current.pct;
      if (canceled) cancelScrub(true);
      else endScrub(pct, true);
      suppressClickRef.current = perfNow() + 420;
      clearTimeout(swipeHudTimerRef.current);
      return;
    }
    if (g.moved) {
      // 滑动结束后短时间内不复位成单击/双击
      suppressClickRef.current = (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()) + 400;
      clearTimeout(swipeHudTimerRef.current);
      swipeHudTimerRef.current = setTimeout(() => setSwipeHud(null), 900);
    }
  };
  // 锁屏 / 抽屉 / 切集时自动结束快进
  useEffect(() => {
    if (locked || drawer) {
      clearTimeout(ffRef.current.timer);
      finishBarPress();
      if (ffRef.current.active) stopFastForward();
      if (scrubRef.current.active) endScrub(scrubRef.current.pct, false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locked, drawer, playUrl]);
  useEffect(() => () => {
    clearTimeout(swipeHudTimerRef.current);
    clearTimeout(ffRef.current.timer);
    clearTimeout(scrubSeekTimerRef.current);
    clearTimeout(scrubSafetyRef.current);
    clearTimeout(lockUiTimerRef.current);
    clearTimeout(lockTriggerTimerRef.current);
    clearInterval(scrubPollRef.current);
    try {
      if (cacheAbortRef.current) cacheAbortRef.current.abort();
    } catch {
      /* ignore */
    }
    stopScrubWatchers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const onStageClick = (e) => {
    const tNow = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    if (tNow < suppressClickRef.current) return;
    if (gestureRef.current.active) return;
    if (e.target.closest('button')) return;
    if (lockedRef.current) {
      // 锁屏时轻点屏幕：唤出左侧解锁按钮（1.8 秒后自动再隐藏），不会误触播放/暂停
      revealLockUi();
      return;
    }
    if (drawerRef.current) {
      lastStageTapRef.current = 0;
      clearTimeout(stageTapTimerRef.current);
      setDrawer(null);
      return;
    }
    const now = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    const DBL_MS = 380;
    if (now - lastStageTapRef.current < DBL_MS) {
      // 第二次点按落在双击窗口内：当作双击，播放 / 暂停，取消尚未执行的单击动作
      lastStageTapRef.current = 0;
      clearTimeout(stageTapTimerRef.current);
      togglePlay();
      wakeControls();
      return;
    }
    lastStageTapRef.current = now;
    clearTimeout(stageTapTimerRef.current);
    // 单击动作稍早执行（220ms，手感跟手），但 lastStageTap 保留满 380ms：
    // 第二下只要落在 380ms 内仍然判为双击，并撤销/覆盖刚才的单击效果（双击会 wakeControls 重新展开 tag）
    stageTapTimerRef.current = setTimeout(() => {
      // 单击只负责收起 / 展开底部 tag，不改变播放状态（暂停状态下也一样）；
      // 播放 / 暂停只交给双击和底部暂停键，避免想关 tag 时反而继续播放。
      if (controlsOnRef.current) {
        clearTimeout(idleTimerRef.current);
        setControlsOn(false);
        setMenu(null);
      } else {
        wakeControls();
        revealSkipCue();
      }
    }, 220);
  };

  // dismiss menus on outside click
  useEffect(() => {
    if (!menu) return;
    const onDown = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) setMenu(null);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [menu]);

  // 系统返回键 / 标题栏后退：先关弹出菜单 → 再关抽屉 → 再退出全屏 → 最后由 smartBack 回详情页
  useEffect(() => {
    return registerBackHandler(() => {
      // 锁屏中按返回键：先解锁，不离开播放页
      if (locked) {
        unlockScreen();
        return true;
      }
      if (menu) {
        setMenu(null);
        return true;
      }
      if (drawer) {
        setDrawer(null);
        return true;
      }
      if (isFullscreen()) {
        void exitFullscreen();
        return true;
      }
      return false;
    });
  }, [menu, drawer, locked, unlockScreen]);

  // 播放页不经过 Shell（独占整窗），Shell 卸载时会把全局 __FEILIN_BACK__ 一起清掉；
  // 这里由播放页自己接管，保证手机返回键永远走「关弹层 → 关抽屉 → 退全屏 → 回本片详情」，
  // 而不是掉回 history.back 那种“回上一个网址”的简单处理。
  useEffect(() => {
    const prev = window.__FEILIN_BACK__;
    const holder = () => {
      const r = smartBack();
      return r === 'exit' ? 'exit' : 'handled';
    };
    window.__FEILIN_BACK__ = holder;
    return () => {
      detachBarWindow();
      if (window.__FEILIN_BACK__ === holder) window.__FEILIN_BACK__ = prev;
    };
  }, []);

  // ---------------- render helpers ----------------
  const animLabel = '菲林动画';
  const animName = (id) => ANIM_SETS.find((a) => a.id === id)?.name || '跟随播放';
  const title = detail?.vod_name || route.query.name || (offlineRouteMeta && offlineRouteMeta.title) || '正在放映';
  const poster = detail?.vod_pic || route.query.pic || (offlineRouteMeta && offlineRouteMeta.poster) || '';

  // ---------------- 截屏保存 ----------------
  const captureScreenshot = useCallback(async () => {
    const v = videoRef.current;
    let fallbackReason = '';
    try {
      if (v && v.videoWidth > 0 && v.videoHeight > 0) {
        const maxW = 1920;
        const scale = v.videoWidth > maxW ? maxW / v.videoWidth : 1;
        const w = Math.max(2, Math.round(v.videoWidth * scale));
        const h = Math.max(2, Math.round(v.videoHeight * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('画布不可用');
        ctx.drawImage(v, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
        if (!dataUrl || dataUrl.length < 32) throw new Error('没有抓取到画面');
        const base64 = dataUrl.split(',')[1];
        const filename = `feilin_${Date.now()}.jpg`;
        if (window.api?.screenshot?.saveImage) {
          await window.api.screenshot.saveImage(base64, filename);
          toast('截屏已保存到相册 · Pictures/菲林放映室', 'success');
          return;
        }
        const a = document.createElement('a');
        a.href = dataUrl;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        toast('截屏已生成', 'success');
        return;
      }
      throw new Error('画面尚未准备好');
    } catch (err) {
      fallbackReason = (err && err.message) || '画面受跨域保护';
    }
    // 直链跨域视频会把 Canvas 标脏，改用原生 PixelCopy 抓取当前窗口
    try {
      if (window.api?.screenshot?.captureScreen) {
        await window.api.screenshot.captureScreen();
        toast('截屏已保存到相册 · Pictures/菲林放映室', 'success');
        return;
      }
    } catch (err2) {
      fallbackReason = (err2 && err2.message) || fallbackReason;
    }
    toast(`截屏失败：${fallbackReason || '当前画面无法抓取'}`, 'error');
  }, [toast]);

  // ---------------- 离线缓存（下载） ----------------
  const cacheActive = cacheState && cacheState.status === 'downloading';
  const cacheDone = !!(offlineMeta || (cacheState && cacheState.status === 'done'));

  const cancelCache = useCallback(() => {
    try {
      if (cacheAbortRef.current) cacheAbortRef.current.abort();
    } catch {
      /* ignore */
    }
  }, []);

  const startCache = useCallback(async () => {
    if (cacheActive) {
      cancelCache();
      return;
    }
    if (cacheDone) {
      toast('这一集已经缓存，可在「我的片库 → 离线缓存」里管理', 'info');
      return;
    }
    if (!playUrl || phase !== 'ready') {
      toast('还没换出可播放的地址，稍后再缓存', 'error');
      return;
    }
    if (offlinePlayRef.current?.isOffline) {
      toast('当前正在播放离线缓存', 'info');
      return;
    }
    const kind = isHlsUrl(playUrl) ? 'hls' : 'mp4';
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    cacheAbortRef.current = controller;
    setCacheState({ status: 'downloading', percent: 0.01, phase: kind === 'hls' ? '读取播放列表' : '连接视频源', detail: '' });
    try {
      const meta = await downloadOffline(
        {
          url: playUrl,
          kind,
          title: title,
          poster: poster,
          sourceName: currentLine?.name || detail?.siteName || '',
          meta: {
            sourceKey: siteKey,
            detailId: vodId,
            episodeIndex: epIndex,
            episodeName: epName,
          },
        },
        (p) => {
          setCacheState({ status: 'downloading', percent: p.percent || 0, phase: p.phase || '缓存中', detail: p.detail || '' });
        },
        controller ? controller.signal : undefined
      );
      setOfflineMeta(meta);
      setCacheState({ status: 'done', percent: 1, phase: '完成', detail: formatOfflineSize(meta.size) });
      toast(`《${title}》已缓存到离线片库`, 'success');
      try {
        window.dispatchEvent(new CustomEvent('feilin:offline'));
      } catch {
        /* ignore */
      }
    } catch (err) {
      const aborted = err && (err.name === 'AbortError' || /取消/.test(String(err.message || '')));
      if (aborted) {
        setCacheState(null);
        toast('已取消离线缓存', 'info');
      } else {
        const msg = (err && err.message) || '缓存失败';
        setCacheState({ status: 'error', error: msg, percent: 0 });
        toast(`缓存失败：${msg}`, 'error');
      }
    } finally {
      if (cacheAbortRef.current === controller) cacheAbortRef.current = null;
    }
  }, [cacheActive, cacheDone, cancelCache, playUrl, phase, title, poster, currentLine, detail, siteKey, vodId, epIndex, epName, toast]);

  // 切集 / 换片时重置上一集的缓存提示与下载任务
  useEffect(() => {
    try {
      if (cacheAbortRef.current) cacheAbortRef.current.abort();
    } catch {
      /* ignore */
    }
    cacheAbortRef.current = null;
    if (!isOfflineRoute) setCacheState(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playUrl]);
  const attempts = resolveInfo?.attempts || [];

  const overlayErr = detailErr || (phase === 'error' ? resolveInfo?.error || '解析接口没能换出可播放的地址' : '');
  // 起播 / 缓冲：与加载、解析一致，盖一层菲林动画浮层（手机上也能复用，不会露出片源的占位帧）
  const bufferingNow =
    phase === 'ready' && (starting || waiting) && !ended && !mediaError && !overlayErr && !detailLoading;
  const [bufferOverlay, setBufferOverlay] = useState(false);
  useEffect(() => {
    if (!bufferingNow) {
      setBufferOverlay(false);
      return undefined;
    }
    const t = setTimeout(() => setBufferOverlay(true), 200);
    return () => clearTimeout(t);
  }, [bufferingNow]);
  // 拖动进度条时画面正在快速 seek，不弹「缓冲中」大浮层，把画面让给居中预览卡
  const showBufferOverlay = bufferOverlay && !scrubbing;
  // 画面中央已有状态浮层（加载/解析/报错）时，不再在进度条上重复画一只菲林
  const stageOverlay =
    detailLoading ||
    phase === 'boot' ||
    phase === 'resolving' ||
    Boolean(detailErr) ||
    Boolean(overlayErr) ||
    Boolean(mediaError) ||
    showBufferOverlay;

  return (
    <div
      ref={playerRef}
      className={cls('player', !controlsOn && 'is-idle', drawer && 'has-drawer', locked && 'is-locked', castDevice && 'is-casting')}
      onPointerDown={onPlayerPointerDown}
      onPointerMove={(e) => {
        // 鼠标移动只唤醒控制栏；触摸交给手势（亮度/音量）与单击/双击
        if (e.pointerType === 'mouse') {
          if (gestureRef.current.active || ffRef.current.active || barPressRef.current.active) return;
          wakeControls();
          return;
        }
        onPlayerPointerMoveTouch(e);
      }}
      onPointerUp={(e) => onPlayerPointerUp(e, false)}
      onPointerCancel={(e) => onPlayerPointerUp(e, true)}
      onMouseLeave={() => {
        if (!lockedRef.current && playingRef.current) setControlsOn(false);
      }}
    >
      <div className="player-stage" ref={stageRef} onClick={onStageClick}>
        <video
          ref={videoRef}
          className="player-video"
          playsInline
          preload="auto"
          style={brightness !== 1 ? { filter: `brightness(${brightness.toFixed(3)})` } : undefined}
          onLoadedMetadata={onLoadedMetadata}
          onCanPlay={() => {
            setStarting(false);
            setWaiting(false);
          }}
          onPlaying={() => {
            startedRef.current = true;
            setPlaying(true);
            setWaiting(false);
            setStarting(false);
            setEnded(false);
            // 缓冲恢复 / 长按快进时不要自动展开底部 tag；起播时控制栏已由挂载逻辑展示
          }}
          onPause={() => {
            setPlaying(false);
            // 长按快进 / 手势过程中的瞬时暂停不要展开底部 tag
            if (!lockedRef.current && !ffRef.current.active && !gestureRef.current.active) setControlsOn(true);
            clearTimeout(idleTimerRef.current);
            if (startedRef.current && !endedRef.current && phase === 'ready') recordNow(false);
          }}
          onWaiting={() => setWaiting(true)}
          onSeeked={onVideoSeeked}
          onEnded={onEnded}
          onError={() => {
            const v = videoRef.current;
            if (playUrl && !hlsRef.current && v?.error) {
              setMediaError(`视频解码或加载失败（${v.error.message || '未知错误'}）。`);
            }
          }}
        />
        {playUrl && !mediaError && (
          <div className="player-vignette" aria-hidden="true" />
        )}
      </div>

      {/* ---------- top bar ---------- */}
      <header className="player-top">
        <div className="pt-left">
          <button
            type="button"
            className="pt-btn pt-back"
            aria-label="返回详情"
            onClick={() => (isOfflineRoute ? navigate('/library?tab=offline') : smartBack())}
          >
            <Icon name="arrowLeft" size={19} />
          </button>
          <div className="pt-title">
            <strong title={title}>{title}</strong>
            <span>
              {episodes.length > 1 ? `${epName} · ` : ''}
              第 {epIndex + 1}/{episodes.length || 1} 集 · {detail?.siteName || ''}
            </span>
          </div>
        </div>
        <div className="pt-right">
          <button type="button" className={cls('pt-pill', drawer === 'ai' && 'is-active')} onClick={() => setDrawer(drawer === 'ai' ? null : 'ai')}>
            <Icon name="sparkle" size={15} /> <span>AI 剧情</span>
          </button>
          <button type="button" className={cls('pt-pill', drawer === 'eps' && 'is-active')} onClick={() => setDrawer(drawer === 'eps' ? null : 'eps')}>
            <Icon name="episodes" size={15} /> <span>选集</span>
          </button>
          <button type="button" className={cls('pt-pill', drawer === 'info' && 'is-active')} onClick={() => setDrawer(drawer === 'info' ? null : 'info')}>
            <Icon name="info" size={15} /> <span>线路</span>
          </button>
          <button type="button" className={cls('pt-pill', drawer === 'keys' && 'is-active')} onClick={() => setDrawer(drawer === 'keys' ? null : 'keys')} title="快捷键">
            <Icon name="keyboard" size={15} />
          </button>
          <WindowControls />
        </div>
        {/* 观影实时时钟：放在顶部栏内，随顶部栏展开显示、待机隐藏 */}
        <div className="player-clock" aria-label="当前时间">{clockText}</div>
      </header>

      {/* ---------- 投屏中状态条 ---------- */}
      {castDevice && (
        <div className="cast-banner" role="status">
          <Icon name="cast" size={15} />
          <span>正在投屏到 {castDevice.name || '电视'}</span>
          <button type="button" onClick={() => void stopCast()}>
            停止
          </button>
        </div>
      )}

      {/* ---------- 左侧悬浮锁：未锁定显示锁图标，锁定后同一按钮切换为解锁图标，1.8 秒后自动淡出，轻点画面重新显示 ---------- */}
      {phase === 'ready' && (locked || (!lockTriggerSuppressed && controlsOn)) && (
        <button
          type="button"
          className={cls('player-side-lock', locked && 'is-locked', locked && !lockUiVisible && 'is-hidden')}
          aria-label={locked ? '解锁画面' : '锁定画面'}
          aria-hidden={locked && !lockUiVisible}
          tabIndex={locked && !lockUiVisible ? -1 : 0}
          title={locked ? '解锁画面' : '锁定画面（防误触）'}
          data-lock-state={locked ? 'locked' : 'unlocked'}
          onClick={(e) => {
            e.stopPropagation();
            if (lockedRef.current) {
              // 上锁后同位置短暂禁止解锁，避免连点刚锁上又立刻解开
              if (Date.now() - lockedAtRef.current < 450) return;
              unlockScreen();
            } else {
              lockScreen();
            }
          }}
        >
          <Icon name={locked ? 'lockOpen' : 'lock'} size={18} />
        </button>
      )}

      {/* ---------- 离线缓存进度 HUD ---------- */}
      {cacheState && cacheState.status !== 'done' && (
        <div className={cls('cache-hud', cacheState.status === 'error' && 'is-error')} role="status" aria-live="polite">
          <span className="cache-hud-ico">
            {cacheState.status === 'downloading' ? <Spinner size={14} /> : <Icon name="alert" size={14} />}
          </span>
          <div className="cache-hud-copy">
            <strong>{cacheState.status === 'downloading' ? `缓存中 ${Math.round((cacheState.percent || 0) * 100)}%` : '离线缓存失败'}</strong>
            <span>
              {cacheState.status === 'downloading'
                ? `${cacheState.phase || '下载中'}${cacheState.detail ? ' · ' + cacheState.detail : ''}`
                : cacheState.error || '请稍后重试'}
            </span>
          </div>
          {cacheState.status === 'downloading' ? (
            <button type="button" className="cache-hud-btn" onClick={cancelCache}>
              取消
            </button>
          ) : (
            <button type="button" className="cache-hud-btn" onClick={() => setCacheState(null)}>
              关闭
            </button>
          )}
        </div>
      )}

      
      {/* ---------- 手势调节（亮度 / 音量）：贴边半透明竖向胶囊，不遮画面中心 ---------- */}
      {swipeHud && !locked && (
        <div className={`swipe-hud is-${swipeHud.kind}${swipeHud.muted ? ' is-muted' : ''}`} role="status" aria-live="polite">
          <span className="swipe-hud-ico">
            <Icon name={swipeHud.kind === 'bright' ? 'sun' : swipeHud.muted ? 'mute' : 'volume'} size={17} />
          </span>
          <span className="swipe-hud-num">
            <strong>{swipeHud.pct}</strong>
            <em>%</em>
          </span>
          <span className="swipe-hud-track" aria-hidden="true">
            <i style={{ height: `${clamp(swipeHud.pct, 0, 100)}%` }} />
            <b style={{ bottom: `calc(${clamp(swipeHud.pct, 0, 100)}% - 7px)` }} />
          </span>
          <span className="swipe-hud-label">{swipeHud.kind === 'bright' ? '亮度' : swipeHud.muted ? '静音' : '音量'}</span>
        </div>
      )}

      {/* ---------- 拖动进度条：居中预览卡（当前/总时长 + 实时抽帧画面 + 字幕） ---------- */}
      {scrubbing && scrubInfo && !locked && (
        <div className="scrub-preview" role="status" aria-live="off">
          <div className="scrub-preview-time">
            <strong>{timecode(scrubInfo.t)}</strong>
            <span>/ {timecode(scrubInfo.dur)}</span>
          </div>
          {scrubThumb ? (
            <div className={cls('scrub-preview-frame', !scrubFrameReady && 'is-pending')}>
              <img src={scrubThumb} alt="" draggable={false} />
              {!scrubFrameReady && (
                <span className="scrub-preview-loading">
                  <i />
                  对帧中
                </span>
              )}
            </div>
          ) : (
            <div className="scrub-preview-frame is-empty">
              <Spinner size={16} />
              <span>正在抓取这一帧…</span>
            </div>
          )}
          {scrubSub && <p className="scrub-preview-sub">{scrubSub}</p>}
        </div>
      )}

      {/* ---------- 长按快进：只保留简洁倍速提示，不加全屏特效 ---------- */}
      {ffActive && !locked && (
        <div className="ff-hud" role="status">
          <strong>快进 {ffRate}×</strong>
        </div>
      )}

      {/* ---------- centre states ---------- */}
      {detailLoading && (
        <div className="player-overlay">
          <FeilinCanvas height={150} mood="buffer" anim="auto" interactive={false} followPointer={false} />
          <h2>正在取回影片资料…</h2>
          <p>{title}</p>
        </div>
      )}

      {!detailLoading && !detailErr && phase === 'resolving' && (
        <div className="player-overlay">
          <FeilinCanvas height={150} mood="buffer" anim="auto" interactive={false} followPointer={false} />
          <h2>正在换出放映拷贝…</h2>
          <p>
            {episodes.length > 1 ? `${epName} · ` : ''}
            {currentLine?.name || '默认线路'} · 正在把网页地址换成可直接播放的直链
          </p>
          <div className="overlay-steps">
            <span className="is-on"><i /> 读取线路地址</span>
            <span className="is-on"><i /> 尝试直连与解析接口</span>
            <span><i /> 挂上播放器</span>
          </div>
        </div>
      )}

      {!detailLoading && detailErr && (
        <div className="player-overlay is-error">
          <FeilinCanvas height={150} mood="paused" anim="auto" interactive={false} followPointer={false} />
          <h2>这部片子暂时放不了</h2>
          <p>{detailErr}</p>
          <div className="overlay-actions">
            <button type="button" className="btn btn-soft" onClick={() => navigate(`/detail/${encodeURIComponent(siteKey)}/${encodeURIComponent(String(vodId))}`)}>
              <Icon name="arrowLeft" size={15} /> 返回详情换线路
            </button>
          </div>
        </div>
      )}

      {!detailLoading && !detailErr && overlayErr && phase !== 'resolving' && (
        <div className="player-overlay is-error">
          <FeilinCanvas height={150} mood="paused" anim="auto" interactive={false} followPointer={false} />
          <h2>这条线路没能换出播放地址</h2>
          <p>{overlayErr}</p>
          {attempts.length > 0 && (
            <ul className="attempt-list">
              {attempts.map((a, i) => (
                <li key={i} className={a.ok ? 'is-ok' : 'is-fail'}>
                  <i>{a.ok ? '✓' : '✕'}</i>
                  <span>{a.name || (a.direct ? '直连' : `尝试 ${i + 1}`)}</span>
                  <em>{a.ok ? `${a.ms}ms` : a.error || `${a.ms}ms`}</em>
                </li>
              ))}
            </ul>
          )}
          <div className="overlay-actions">
            <button type="button" className="btn btn-primary" onClick={() => setNonce((n) => n + 1)}>
              <Icon name="refresh" size={15} /> 重试本线路
            </button>
            {hasNext && (
              <button type="button" className="btn btn-soft" onClick={() => goEp(epIndex + 1)}>
                试下一集 <Icon name="chevronRight" size={15} />
              </button>
            )}
            <button type="button" className="btn btn-soft" onClick={() => setDrawer('info')}>
              <Icon name="reel" size={15} /> 换线路
            </button>
            <button type="button" className="btn btn-soft" onClick={() => navigate(`/detail/${encodeURIComponent(siteKey)}/${encodeURIComponent(String(vodId))}`)}>
              去详情页换源
            </button>
          </div>
        </div>
      )}

      {!detailLoading && !detailErr && phase === 'ready' && mediaError && !overlayErr && (
        <div className="player-overlay is-error">
          <FeilinCanvas height={150} mood="paused" anim="auto" interactive={false} followPointer={false} />
          <h2>放映机卡住了</h2>
          <p>{mediaError}</p>
          <div className="overlay-actions">
            <button type="button" className="btn btn-primary" onClick={() => { setMediaError(''); setNonce((n) => n + 1); }}>
              <Icon name="refresh" size={15} /> 重新加载
            </button>
            {hasNext && (
              <button type="button" className="btn btn-soft" onClick={() => goEp(epIndex + 1)}>
                下一集
              </button>
            )}
            <button type="button" className="btn btn-soft" onClick={() => setDrawer('eps')}>
              换一条线路
            </button>
          </div>
        </div>
      )}

      {showBufferOverlay && !ended && (
        <div className="player-overlay is-buffer">
          <FeilinCanvas height={150} mood="buffer" anim="auto" interactive={false} followPointer={false} />
          <h2>{starting ? '正在接上放映拷贝…' : '缓冲中，菲林正在接胶片…'}</h2>
          <p>
            {epName} · {starting ? '菲林正在把这一集接进放映机' : '网速慢了一拍，正在等下一段胶片'}
          </p>
        </div>
      )}

      {phase === 'ready' && waiting && !showBufferOverlay && !scrubbing && !ended && !mediaError && !overlayErr && (
        <div className="wait-badge">
          <Spinner size={15} /> 缓冲中，菲林正在接胶片…
        </div>
      )}

      {phase === 'ready' && skipCue && skipCueVisible && !scrubbing && !ended && !locked && !detailLoading && !overlayErr && !mediaError && (
        <button
          type="button"
          className={cls('skip-cue', skipCue === 'outro' && 'is-outro')}
          onClick={skipCue === 'intro' ? skipIntroNow : skipOutroNow}
        >
          <Icon name="fastForward" size={15} />
          <span>
            {skipCue === 'intro'
              ? `跳过片头 · ${timecode(skipIntroSec)}`
              : hasNext
                ? '跳过片尾 · 下一集'
                : '跳过片尾'}
          </span>
          <Icon name="chevronRight" size={14} />
        </button>
      )}

      {ended && phase === 'ready' && (
        <div className="ended-card" role="dialog" aria-label="本集放映完毕">
          <span className="ended-perfs is-top" aria-hidden="true" />
          <span className="ended-perfs is-bottom" aria-hidden="true" />
          <img className="ended-mascot" src="./assets/frames/cheer/05.png" alt="" draggable={false} />
          <div className="ended-head">
            <span className="ended-kicker">THE END</span>
            <span className="ended-chip">{epName}</span>
          </div>
          <div className="ended-title">本集放映完毕</div>
          <p className="ended-sub">{title}</p>
          {countdown != null && hasNext ? (
            <>
              <div className="ended-next">
                <div className="ended-next-row">
                  <span className="ended-next-label">即将自动播放下一集</span>
                  <span className="ended-next-name">{episodes[epIndex + 1]?.name}</span>
                  <span className="ended-sec">
                    {countdown}
                    <i>s</i>
                  </span>
                </div>
                <div className="ended-count">
                  <i style={{ width: `${(countdown / 5) * 100}%` }} />
                </div>
              </div>
              <div className="ended-actions">
                <button type="button" className="ended-btn is-primary" onClick={() => goEp(epIndex + 1)}>
                  <Icon name="play" size={14} /> 立即播放下一集
                </button>
                <button type="button" className="ended-btn is-ghost" onClick={() => setCountdown(null)}>
                  留在这里
                </button>
              </div>
            </>
          ) : (
            <div className="ended-actions">
              <button type="button" className="ended-btn is-primary" onClick={togglePlay}>
                <Icon name="refresh" size={14} /> 再放一遍
              </button>
              {hasNext && (
                <button type="button" className="ended-btn is-soft" onClick={() => goEp(epIndex + 1)}>
                  下一集 <Icon name="chevronRight" size={14} />
                </button>
              )}
              <button type="button" className="ended-btn is-ghost" onClick={() => smartBack()}>
                返回详情
              </button>
            </div>
          )}
        </div>
      )}

      {/* ---------- drawer ---------- */}
      {drawer && (
        <aside className={cls('player-drawer', `drawer-${drawer}`)}>
          {drawer === 'eps' && (
            <div className="eps-panel">
              <div className="drawer-head">
                <h3>选集放映</h3>
                <button type="button" className="icon-btn" aria-label="关闭选集" onClick={() => setDrawer(null)}>
                  <Icon name="x" size={16} />
                </button>
              </div>
              {lines.length > 1 && (
                <div className="drawer-lines">
                  {lines.map((l, i) => (
                    <button
                      key={i}
                      type="button"
                      className={cls('fchip', i === lineIndex && 'is-active')}
                      onClick={() => {
                        const eps = l.episodes || [];
                        if (!eps.length) return;
                        goEp(i === lineIndex ? epIndex : Math.min(epIndex, eps.length - 1), i);
                      }}
                    >
                      {l.name || `线路 ${i + 1}`} <em>{l.episodes?.length || 0}</em>
                    </button>
                  ))}
                </div>
              )}
              <div className="drawer-eps-meta">
                <span>{currentLine?.name || '默认线路'} · 共 {episodes.length} 集</span>
                <label className="inline-toggle">
                  <Toggle checked={autoNext} onChange={setAutoNext} label="自动连播" />
                  <span>自动连播</span>
                </label>
              </div>
              <div className="drawer-eps-grid">
                {episodes.map((e, i) => (
                  <button
                    key={i}
                    type="button"
                    className={cls('ep-btn', i === epIndex && 'is-current')}
                    onClick={() => goEp(i)}
                    title={e.name}
                  >
                    {e.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {drawer === 'ai' && (
            <div className="ai-drawer">
              <div className="drawer-head">
                <h3>AI 剧情助手</h3>
                <button type="button" className="icon-btn" aria-label="关闭 AI 面板" onClick={() => setDrawer(null)}>
                  <Icon name="x" size={16} />
                </button>
              </div>
              <AiPanel
                detail={detail}
                lineName={currentLine?.name || ''}
                epIndex={epIndex}
                epName={epName}
                epTotal={episodes.length}
                videoRef={videoRef}
              />
            </div>
          )}

          {drawer === 'info' && (
            <div className="info-panel">
              <div className="drawer-head">
                <h3>放映信息</h3>
                <button type="button" className="icon-btn" aria-label="关闭信息面板" onClick={() => setDrawer(null)}>
                  <Icon name="x" size={16} />
                </button>
              </div>
              {lines.length > 1 && (
                <div className="info-lines">
                  <h4>切换线路</h4>
                  <div className="drawer-lines">
                    {lines.map((l, i) => {
                      const leps = l.episodes || [];
                      return (
                        <button
                          key={i}
                          type="button"
                          className={cls('fchip', i === lineIndex && 'is-active')}
                          disabled={!leps.length}
                          onClick={() => {
                            if (!leps.length) return;
                            if (i === lineIndex) { setDrawer(null); return; }
                            goEp(Math.min(epIndex, leps.length - 1), i);
                          }}
                        >
                          {l.name || `线路 ${i + 1}`} <em>{leps.length}</em>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              <dl className="info-list">
                <div><dt>影片</dt><dd>{title}</dd></div>
                <div><dt>剧集</dt><dd>{epName}（{epIndex + 1}/{episodes.length || 1}）</dd></div>
                <div><dt>片源</dt><dd>{detail?.siteName || '—'}</dd></div>
                <div><dt>线路</dt><dd>{currentLine?.name || '默认线路'}</dd></div>
                <div><dt>换链方式</dt><dd>{resolveInfo?.direct ? '原始直链' : resolveInfo?.parseName ? `解析：${resolveInfo.parseName}` : '—'} · {resolveInfo?.ms ?? 0}ms</dd></div>
                <div><dt>清晰度</dt><dd>{levels.length ? `${levels.length} 档自适应（当前 ${level < 0 ? '自动' : levels[level]?.name || level}）` : '单一码率'}</dd></div>
                <div className="info-url"><dt>播放地址</dt><dd title={playUrl}>{playUrl || '—'}</dd></div>
              </dl>
              {attempts.length > 0 && (
                <div className="info-attempts">
                  <h4>换链尝试记录</h4>
                  <ul className="attempt-list">
                    {attempts.map((a, i) => (
                      <li key={i} className={a.ok ? 'is-ok' : 'is-fail'}>
                        <i>{a.ok ? '✓' : '✕'}</i>
                        <span>{a.name || '直连'}</span>
                        <em>{a.ok ? `${a.ms}ms` : a.error || `${a.ms}ms`}</em>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="info-actions">
                <button
                  type="button"
                  className="btn btn-soft"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(playUrl);
                      toast('播放地址已复制到剪贴板', 'success');
                    } catch {
                      toast('复制失败', 'error');
                    }
                  }}
                >
                  <Icon name="link" size={15} /> 复制播放地址
                </button>
                <button
                  type="button"
                  className="btn btn-soft"
                  onClick={async () => {
                    try {
                      const res = await api.player.open(playUrl, title);
                      if (res?.player) toast('已交给外部播放器打开', 'success');
                    } catch (err) {
                      toast(errorText(err), 'error');
                    }
                  }}
                >
                  <Icon name="external" size={15} /> 用外部播放器打开
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => setNonce((n) => n + 1)}>
                  <Icon name="refresh" size={15} /> 重新换链
                </button>
              </div>
            </div>
          )}

          {drawer === 'cast' && (
            <div className="cast-panel">
              <div className="drawer-head">
                <h3>投屏到电视</h3>
                <button type="button" className="icon-btn" aria-label="关闭投屏面板" onClick={() => setDrawer(null)}>
                  <Icon name="x" size={16} />
                </button>
              </div>
              {castDevice && (
                <div className="cast-now">
                  <div>
                    <strong>{castDevice.name || '电视'}</strong>
                    <span>正在投屏 · {castDevice.model || castDevice.host || 'DLNA 设备'}</span>
                  </div>
                  <button type="button" className="btn btn-soft" onClick={() => void stopCast()}>
                    停止投屏
                  </button>
                </div>
              )}
              {!castOk ? (
                <div className="cast-empty">
                  <Icon name="cast" size={30} />
                  <p>当前环境不支持投屏</p>
                  <span>投屏功能在手机端和电脑端可用，需要和电视连在同一个 Wi-Fi 下。</span>
                </div>
              ) : (
                <>
                  <div className="cast-toolbar">
                    <span>{castScanning ? '正在搜索同一 Wi-Fi 下的电视…' : castError ? '没有搜索到可投屏设备' : `发现 ${castDevices.length} 台设备`}</span>
                    <button type="button" className="btn btn-ghost" onClick={() => void scanCast()} disabled={castScanning}>
                      <Icon name="refresh" size={14} /> 重新搜索
                    </button>
                  </div>
                  {castError && <p className="cast-error">{castError}</p>}
                  {castScanning && (
                    <div className="cast-scanning">
                      <Spinner size={15} /> 正在向局域网广播查找投屏设备…
                    </div>
                  )}
                  {castDevices.length > 0 && (
                    <div className="cast-list">
                      {castDevices.map((d) => {
                        const key = d.id || d.controlUrl || d.name;
                        const curKey = castDevice ? castDevice.id || castDevice.controlUrl || castDevice.name : '';
                        const active = !!castDevice && curKey === key;
                        const busy = castBusy === key;
                        return (
                          <button
                            key={key}
                            type="button"
                            className={cls('cast-item', active && 'is-active')}
                            disabled={busy}
                            onClick={() => (active ? void stopCast() : void startCast(d))}
                          >
                            <span className="cast-item-icon">
                              <Icon name="tv" size={20} />
                            </span>
                            <span className="cast-item-text">
                              <strong>{d.name || '未命名设备'}</strong>
                              <em>{d.model || d.host || 'DLNA 电视'}</em>
                            </span>
                            <span className={cls('cast-item-tag', active && 'is-on')}>
                              {busy ? <Spinner size={13} /> : active ? '正在投屏' : '投屏'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {!castScanning && !castError && castDevices.length === 0 && (
                    <div className="cast-empty">
                      <Icon name="cast" size={30} />
                      <p>没有发现投屏设备</p>
                      <span>请确认手机 / 电脑和电视在同一个 Wi-Fi，电视已打开「无线投屏 / DLNA」或同一网络下的电视盒子，然后点「重新搜索」。</span>
                    </div>
                  )}
                  <p className="cast-tip">投屏会把当前播放地址直接交给电视播放；切集或换线路时会自动把新地址推给电视，离开播放页会自动停止投屏。</p>
                </>
              )}
            </div>
          )}

          {drawer === 'keys' && (
            <div className="keys-panel">
              <div className="drawer-head">
                <h3>放映快捷键</h3>
                <button type="button" className="icon-btn" aria-label="关闭快捷键" onClick={() => setDrawer(null)}>
                  <Icon name="x" size={16} />
                </button>
              </div>
              <div className="keys-grid">
                {[
                  ['Space / K', '播放 / 暂停'],
                  ['← / →', '快退 / 快进 10 秒'],
                  ['J / L', '快退 / 快进 30 秒'],
                  ['↑ / ↓', '音量加减'],
                  ['M', '静音'],
                  ['F', '全屏 / 退出全屏'],
                  ['P / N', '上一集 / 下一集'],
                  ['C', '投屏到电视'],
                  ['Esc', '关闭面板 / 返回（锁屏时解锁）'],
                  ['单击画面', '胶片条收起待机 / 唤醒'],
                  ['双击画面', '播放 / 暂停'],
                ].map(([k, d]) => (
                  <div key={k} className="key-row">
                    <kbd>{k}</kbd>
                    <span>{d}</span>
                  </div>
                ))}
              </div>
              <p className="keys-tip">提示：拖拽胶片进度条可以快速定位，菲林会抓稳进度条陪你一起看。</p>
            </div>
          )}
        </aside>
      )}

      {/* ---------- bottom deck ---------- */}
      <div className="player-deck">
        <div
          className={cls('filmbar', scrubbing && 'is-scrubbing')}
          ref={barRef}
          onPointerDown={onBarDown}
          onPointerMove={onBarMove}
          onPointerUp={onBarUp}
          onPointerCancel={onBarCancel}
          onPointerLeave={onBarLeave}
          role="slider"
          aria-label="播放进度"
          aria-valuemin={0}
          aria-valuemax={100}
          tabIndex={-1}
        >
          <div className="filmbar-hit-area" />
          <div className="filmbar-track">
            <div className="filmbar-buffer" ref={bufRef} />
            <div className="filmbar-played" ref={playedRef} />
            <div className="filmbar-head" ref={headRef}><i /></div>
          </div>
          <div className="filmbar-tip" ref={tipRef}>00:00</div>
          {!stageOverlay && (
            <>
              <FeilinCanvas
                height={102}
                mood={controlsOn ? mood : 'idle'}
                anim={controlsOn ? animOpen : animIdle}
                speed={rate}
                interactive={false}
                followPointer={false}
                rigRef={rigRef}
                className="filmbar-mascot"
                style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
              />
              <button type="button" className="filmbar-mascot-hit" ref={hitRef} onClick={pokeMascot} aria-label="和菲林互动" title="戳一下菲林" />
              {bubble && (
                <div className="filmbar-bubble" ref={bubbleRef} key={bubble.id}>
                  {bubble.text}
                </div>
              )}
            </>
          )}
        </div>

        <div className="player-controls">
          <div className="pc-left">
            <button type="button" className="pc-btn" aria-label="上一集" disabled={!hasPrev} onClick={() => goEp(epIndex - 1)} title="上一集 (P)">
              <Icon name="prev" size={19} />
            </button>
            <button type="button" className="pc-btn pc-play" aria-label={playing ? '暂停' : '播放'} onClick={togglePlay} title="播放 / 暂停 (Space)">
              <Icon name={playing ? 'pause' : 'play'} size={22} />
            </button>
            <button type="button" className="pc-btn" aria-label="下一集" disabled={!hasNext} onClick={() => goEp(epIndex + 1)} title="下一集 (N)">
              <Icon name="next" size={19} />
            </button>
            <div className="pc-time">
              <span ref={curTimeRef} className="mono">00:00</span>
              <span className="pc-slash">/</span>
              <span ref={durRef} className="mono dim pc-dur">00:00</span>
            </div>
            {episodes.length > 1 && <span className="pc-ep-chip">{epName}</span>}
          </div>

          <div className="pc-right">
            <div className="pc-volume">
              <button type="button" className="pc-btn" aria-label={muted ? '取消静音' : '静音'} onClick={() => setMuted((m) => !m)} title="静音 (M)">
                <Icon name={muted || volume === 0 ? 'mute' : 'volume'} size={19} />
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
            </div>

            <div className="pc-menu-wrap pc-anim-wrap" ref={menu === 'anim' ? menuRef : null}>
              <button type="button" className={cls('pc-pill', menu === 'anim' && 'is-active')} onClick={() => setMenu(menu === 'anim' ? null : 'anim')} title="切换菲林的动画组">
                <span className="pc-feilin-dot" /> {animLabel}
                <Icon name="chevronUp" size={13} />
              </button>
              {menu === 'anim' && (
                <div className="pc-pop anim-pop">
                  <div className="pop-title">
                    展开状态 <em>鼠标唤出控制栏时</em>
                  </div>
                  <div className="anim-opts">
                    {OPEN_ANIM_IDS.map((id) => {
                      const a = ANIM_SETS.find((x) => x.id === id);
                      return (
                        <button
                          key={id}
                          type="button"
                          className={cls('anim-opt', animOpen === id && 'is-active')}
                          title={a?.hint}
                          onClick={() => {
                            setAnimOpen(id);
                            patchSettings({ mascotAnimOpen: id });
                            rigRef.current?.react('hop', 0.6);
                            say(id === 'auto' ? '交给我，跟着播放状态来！' : `展开时：${a?.name}！`);
                          }}
                        >
                          {a?.name}
                        </button>
                      );
                    })}
                  </div>
                  <div className="pop-title">
                    待机状态 <em>控制栏收起后</em>
                  </div>
                  <div className="anim-opts">
                    {IDLE_ANIM_IDS.map((id) => {
                      const a = ANIM_SETS.find((x) => x.id === id);
                      return (
                        <button
                          key={id}
                          type="button"
                          className={cls('anim-opt', animIdle === id && 'is-active')}
                          title={a?.hint}
                          onClick={() => {
                            setAnimIdle(id);
                            patchSettings({ mascotAnimIdle: id });
                            rigRef.current?.react('hop', 0.6);
                            say(`待机时：${a?.name}！`);
                          }}
                        >
                          {a?.name}
                        </button>
                      );
                    })}
                  </div>
                  <p className="anim-pop-note">
                    当前：展开 {animName(animOpen)} · 待机 {animName(animIdle)}
                  </p>
                </div>
              )}
            </div>

            <div className="pc-menu-wrap" ref={menu === 'rate' ? menuRef : null}>
              <button type="button" className={cls('pc-pill', menu === 'rate' && 'is-active')} onClick={() => setMenu(menu === 'rate' ? null : 'rate')} title="播放速度">
                {rate}x <Icon name="chevronUp" size={13} />
              </button>
              {menu === 'rate' && (
                <div className="pc-pop rate-pop">
                  <div className="rate-sec">
                    <span className="rate-label">播放倍速</span>
                    <div className="rate-grid">
                      {RATES.map((r) => (
                        <button
                          key={r}
                          type="button"
                          className={cls('rate-opt', rate === r && 'is-active')}
                          onClick={() => {
                            setRate(r);
                            setMenu(null);
                          }}
                        >
                          {r}×
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="rate-sec">
                    <span className="rate-label">长按快进</span>
                    <div className="rate-grid is-four">
                      {FF_RATES.map((r) => (
                        <button
                          key={r}
                          type="button"
                          className={cls('rate-opt', ffRate === r && 'is-active')}
                          onClick={() => {
                            setFfRate(r);
                            setMenu(null);
                          }}
                        >
                          {r}×
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {levels.length > 0 && (
              <div className="pc-menu-wrap pc-quality-wrap" ref={menu === 'quality' ? menuRef : null}>
                <button type="button" className={cls('pc-pill', menu === 'quality' && 'is-active')} onClick={() => setMenu(menu === 'quality' ? null : 'quality')} title="清晰度">
                  {level < 0 ? '自动' : levels[level]?.name || `${level}`} <Icon name="chevronUp" size={13} />
                </button>
                {menu === 'quality' && (
                  <div className="pc-pop slim-pop">
                    <button type="button" className={cls('pop-item', level === -1 && 'is-active')} onClick={() => { setLevel(-1); setMenu(null); }}>
                      <strong>自动</strong>
                      {level === -1 && <Icon name="check" size={14} />}
                    </button>
                    {levels.map((l) => (
                      <button
                        key={l.index}
                        type="button"
                        className={cls('pop-item', level === l.index && 'is-active')}
                        onClick={() => {
                          setLevel(l.index);
                          setMenu(null);
                        }}
                      >
                        <strong>{l.name}</strong>
                        {level === l.index && <Icon name="check" size={14} />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <button type="button" className={cls('pc-btn', drawer === 'eps' && 'is-active')} aria-label="选集" onClick={() => setDrawer(drawer === 'eps' ? null : 'eps')} title="选集">
              <Icon name="episodes" size={19} />
            </button>
            <button
              type="button"
              className="pc-btn pc-pip-btn"
              aria-label="画中画"
              title="画中画"
              onClick={async () => {
                const v = videoRef.current;
                try {
                  if (document.pictureInPictureElement) await document.exitPictureInPicture();
                  else await v?.requestPictureInPicture?.();
                } catch {
                  toast('当前视频不支持画中画', 'error');
                }
              }}
            >
              <Icon name="pip" size={19} />
            </button>
            <button
              type="button"
              className={cls('pc-btn pc-cast-btn', (drawer === 'cast' || castDevice) && 'is-active')}
              aria-label="投屏"
              title="投屏到电视"
              onClick={openCast}
            >
              <Icon name="cast" size={19} />
            </button>
            <button type="button" className="pc-btn pc-shot-btn" aria-label="截屏" title="截屏保存到相册" onClick={captureScreenshot}>
              <Icon name="camera" size={19} />
            </button>
            <button
              type="button"
              className={cls(
                'pc-btn pc-cache-btn',
                cacheDone && 'is-active',
                cacheActive && 'is-downloading'
              )}
              aria-label={cacheActive ? '取消离线缓存' : cacheDone ? '已缓存' : '离线缓存'}
              title={
                cacheActive
                  ? `缓存中 ${Math.round((cacheState.percent || 0) * 100)}%（点击取消）`
                  : cacheDone
                    ? '已缓存到离线片库'
                    : '离线缓存这一集（无网也能看）'
              }
              disabled={!playUrl || phase !== 'ready'}
              onClick={startCache}
            >
              {cacheActive ? (
                <span className="pc-cache-pct">{Math.round((cacheState.percent || 0) * 100)}%</span>
              ) : (
                <Icon name={cacheDone ? 'check' : 'download'} size={19} />
              )}
            </button>
            <button type="button" className="pc-btn" aria-label={isFs ? '退出全屏' : '全屏'} onClick={toggleFullscreen} title="全屏 (F)">
              <Icon name={isFs ? 'exitFullscreen' : 'fullscreen'} size={19} />
            </button>
          </div>
        </div>
      </div>
      <PlayerToasts />
    </div>
  );
}