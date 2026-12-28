// HLS 分片预取加速器
// 很多公开采集站的单连接速度只有 100~200KB/s，但同一 CDN 允许多个连接并发，
// 4 个连接一起拉能把有效速度提高约 1.5~2 倍，并且提前把后面的分片放进内存，
// 播放到下一个分片时直接从内存交付，不再等网络。
//
// 做法：
// - 自定义 hls.js 的 fragment loader；
// - 拿到媒体播放列表后，用独立 fetch 并发预取当前分片之后的若干个 ts 分片；
// - hls.js 请求分片时，如果已经在内存里就直接回调 onSuccess；
//   还没下完就等同一个 fetch；预取失败或遇到 byte-range 分片则回退原来的 XHR loader。
export function createHlsAccelerator(Hls, options = {}) {
  const CONCURRENCY = Math.max(1, options.concurrency || 4);
  const AHEAD = Math.max(2, options.ahead || 8);
  const PREFETCH_TIMEOUT = Math.max(4000, options.timeout || 20000);
  const DefaultLoader = Hls.DefaultConfig && Hls.DefaultConfig.loader;
  if (!DefaultLoader) {
    return { Loader: null, bind() {}, destroy() {} };
  }

  let destroyed = false;
  let frags = []; // { url, start, duration }
  let urlIndex = new Map();
  const cache = new Map(); // url -> { state, data, index, ctrl, promise, startedAt, loadedAt }
  const failed = new Set(); // 本次片源预取失败过的 URL，避免反复重试
  const queue = [];
  const queued = new Set();

  const makeStats = () => ({
    aborted: false,
    loaded: 0,
    retry: 0,
    total: 0,
    chunkCount: 0,
    bwEstimate: 0,
    loading: { start: 0, first: 0, end: 0 },
    parsing: { start: 0, end: 0 },
    buffering: { start: 0, first: 0, end: 0 },
  });

  function resetStats(stats) {
    if (!stats) return;
    stats.aborted = false;
    stats.loaded = 0;
    stats.total = 0;
    stats.chunkCount = 0;
    stats.bwEstimate = 0;
    stats.loading = { start: 0, first: 0, end: 0 };
    stats.parsing = { start: 0, end: 0 };
    stats.buffering = { start: 0, first: 0, end: 0 };
  }

  function abortEntry(entry) {
    if (!entry) return;
    if (entry.state === 'loading') {
      entry.state = 'aborted';
      try { entry.ctrl?.abort(); } catch { /* ignore */ }
    } else if (entry.state === 'done') {
      entry.state = 'aborted';
    }
  }

  function loadingCount() {
    let n = 0;
    for (const e of cache.values()) if (e.state === 'loading') n++;
    return n;
  }

  function pump() {
    if (destroyed) return;
    while (loadingCount() < CONCURRENCY && queue.length) {
      const url = queue.shift();
      queued.delete(url);
      if (cache.has(url) || failed.has(url)) continue;
      const idx = urlIndex.get(url);
      if (idx == null) continue;
      if (idx < cursor - 1 || idx > cursor + AHEAD) continue; // 用户已切走，丢掉过期任务
      const ctrl = new AbortController();
      const startedAt = performance.now();
      const entry = { state: 'loading', data: null, index: idx, ctrl, promise: null, startedAt, loadedAt: 0 };
      cache.set(url, entry);
      const timer = setTimeout(() => {
        try { ctrl.abort(); } catch { /* ignore */ }
      }, PREFETCH_TIMEOUT);
      entry.promise = fetch(url, {
        mode: 'cors',
        credentials: 'omit',
        signal: ctrl.signal,
      })
        .then((res) => {
          if (!res.ok) throw new Error('HTTP ' + res.status);
          return res.arrayBuffer();
        })
        .then((buf) => {
          if (entry.state === 'aborted' || destroyed) return;
          entry.data = buf;
          entry.loadedAt = performance.now();
          entry.state = 'done';
          pump();
        })
        .catch(() => {
          if (entry.state === 'aborted' || destroyed) return;
          entry.state = 'failed';
          failed.add(url);
          if (cache.get(url) === entry) cache.delete(url);
          pump();
        })
        .finally(() => clearTimeout(timer));
    }
  }

  let cursor = 0;
  function trimWindow(idx, includeCurrent = false) {
    for (const [url, entry] of Array.from(cache.entries())) {
      if (entry.index < idx - 1 || entry.index > idx + AHEAD) {
        abortEntry(entry);
        cache.delete(url);
      }
    }
    queue.length = 0;
    queued.clear();
    const start = idx + (includeCurrent ? 0 : 1);
    const end = Math.min(frags.length, idx + 1 + AHEAD);
    for (let i = start; i < end; i++) {
      const u = frags[i]?.url;
      if (!u || cache.has(u) || queued.has(u) || failed.has(u)) continue;
      queued.add(u);
      queue.push(u);
    }
    pump();
  }

  function indexAt(t) {
    if (!frags.length) return -1;
    for (let i = 0; i < frags.length; i++) {
      if (frags[i].start + frags[i].duration > t + 0.01) return i;
    }
    return frags.length - 1;
  }

  function touch(url) {
    if (!url || !frags.length) return;
    const idx = urlIndex.get(url);
    if (idx == null) return;
    cursor = idx;
    trimWindow(idx);
  }

  let lastDetails = null;
  function loadPlaylistLevel(level, hls) {
    const details = level && level.details;
    const list = details && details.fragments;
    if (!Array.isArray(list) || !list.length) return;
    if (details === lastDetails) return;
    if (list.some((f) => f && f.byteRange && f.byteRange.length > 0)) return; // 字节范围分片不做整段预取
    const base =
      details.url ||
      (typeof level.url === 'string' ? level.url : '') ||
      (typeof hls?.url === 'string' ? hls.url : '');
    const next = [];
    const seen = new Map();
    for (const f of list) {
      const raw = f && (f.url || f.relurl);
      if (!raw) continue;
      let abs = raw;
      if (base && !/^https?:\/\//i.test(raw)) {
        try { abs = new URL(raw, base).href; } catch { continue; }
      }
      if (seen.has(abs)) continue; // 同一地址出现多次（如 byte-range），放弃预取这个列表
      seen.set(abs, next.length);
      next.push({ url: abs, start: Number(f.start || 0), duration: Number(f.duration || 0) });
    }
    if (!next.length) return;
    lastDetails = details;
    // 清掉上一个清晰度/片源的缓存
    for (const e of cache.values()) abortEntry(e);
    cache.clear();
    failed.clear();
    queue.length = 0;
    queued.clear();
    frags = next;
    urlIndex = seen;
    let t = 0;
    try {
      t = Number(hls?.media?.currentTime || hls?.startPosition || 0);
    } catch { /* ignore */ }
    let idx = 0;
    for (let i = 0; i < frags.length; i++) {
      if (frags[i].start + frags[i].duration > t + 0.01) { idx = i; break; }
    }
    cursor = idx;
    trimWindow(idx);
  }

  class FastLoader {
    constructor(config) {
      this.stats = makeStats();
      this.inner = new DefaultLoader(config);
      // 共享同一个 stats 对象：hls.js 的 FragmentLoader 会把 frag.stats 指向 loader.stats，
      // 回退原加载器时也要继续写这个对象，带宽估算和统计才准确。
      this.inner.stats = this.stats;
      this.context = null;
      this._callbacks = null;
      this._aborted = false;
      this._waitEntry = null;
      this._usingInner = false;
    }

    load(context, config, callbacks) {
      if (context.type !== 'media-fragment' || context.rangeEnd > 0 || context.rangeStart > 0) {
        this._usingInner = true;
        this.context = context;
        this.inner.load(context, config, callbacks);
        return;
      }
      touch(context.url);
      const entry = cache.get(context.url);
      if (entry && entry.state === 'done' && entry.data) {
        this._deliverCached(context, callbacks, entry);
        return;
      }
      if (entry && entry.state === 'loading' && entry.promise) {
        // 已在预取中：等同一个请求，不再重复拉一份
        this.context = context;
        this._callbacks = callbacks;
        const self = this;
        this._waitEntry = entry;
        this.stats.loading.start = performance.now();
        entry.promise.then(() => {
          if (self._aborted || self._usingInner || self._waitEntry !== entry) return;
          if (entry.state === 'done' && entry.data) {
            cache.delete(context.url);
            self._deliverCached(context, callbacks, entry);
          } else {
            // 预取失败，回退原加载器重新请求
            self._usingInner = true;
            resetStats(self.stats);
            self.inner.load(context, config, callbacks);
          }
        });
        return;
      }
      this._usingInner = true;
      this.context = context;
      this.inner.load(context, config, callbacks);
    }

    _deliverCached(context, callbacks, entry) {
      cache.delete(context.url);
      this.context = context;
      this._callbacks = callbacks;
      const stats = this.stats;
      resetStats(stats);
      const started = entry.startedAt || performance.now();
      const ended = entry.loadedAt || performance.now();
      const elapsedMs = Math.max(1, ended - started);
      Promise.resolve().then(() => {
        if (this._aborted) {
          stats.aborted = true;
          callbacks.onAbort?.(stats, context, null);
          return;
        }
        stats.loaded = entry.data.byteLength;
        stats.total = entry.data.byteLength;
        stats.chunkCount = 1;
        stats.loading.start = started;
        stats.loading.first = started;
        stats.loading.end = ended;
        stats.bwEstimate = Math.round((entry.data.byteLength * 8000) / elapsedMs);
        callbacks.onSuccess({ url: context.url, data: entry.data, code: 200 }, stats, context, null);
      });
    }

    abort() {
      this._aborted = true;
      if (!this._usingInner) {
        const s = this.stats;
        if (s) s.aborted = true;
        if (this._waitEntry) this._waitEntry = null;
        if (this.context && this._callbacks?.onAbort) {
          try { this._callbacks.onAbort(s, this.context, null); } catch { /* ignore */ }
        }
      }
      try { this.inner.abort(); } catch { /* ignore */ }
    }

    destroy() {
      this._aborted = true;
      try { this.inner.destroy(); } catch { /* ignore */ }
      this.context = null;
      this._callbacks = null;
      this._waitEntry = null;
    }

    getCacheAge() {
      try { return this.inner.getCacheAge ? this.inner.getCacheAge() : null; } catch { return null; }
    }

    getResponseHeader(name) {
      try { return this.inner.getResponseHeader ? this.inner.getResponseHeader(name) : null; } catch { return null; }
    }
  }

  return {
    Loader: FastLoader,
    // 拖动进度条时调用：立即按目标时间定位到对应分片并优先预取，
    // 这样随后设置 currentTime 时 hls.js 请求目标分片能直接命中内存或等待同一次下载。
    warmAt(t) {
      if (destroyed || !frags.length || !Number.isFinite(t)) return;
      const idx = indexAt(t);
      if (idx < 0) return;
      cursor = idx;
      trimWindow(idx, true);
    },
    bind(hls) {
      hls.on(Hls.Events.LEVEL_LOADED, (_e, data) => {
        if (destroyed) return;
        const level = data.levelInfo || (data.level != null ? hls.levels?.[data.level] : null);
        const details = data.details || level?.details;
        if (details) loadPlaylistLevel({ details, url: details.url || level?.url }, hls);
      });
      hls.on(Hls.Events.LEVEL_SWITCHED, (_e, data) => {
        if (destroyed) return;
        const level = hls.levels?.[data.level];
        if (level && level.details) loadPlaylistLevel({ details: level.details, url: level.details.url || level.url }, hls);
      });
      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (data?.fatal) destroy();
      });
    },
    destroy() {
      destroyed = true;
      for (const e of cache.values()) abortEntry(e);
      cache.clear();
      failed.clear();
      queue.length = 0;
      queued.clear();
      frags = [];
      urlIndex = new Map();
      lastDetails = null;
    },
  };
}