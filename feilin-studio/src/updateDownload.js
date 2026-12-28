// 应用内更新下载的全局状态：多个页面（启动横幅 / 设置页）共享同一份下载状态，
// 重复点击只复用同一个原生 DownloadManager 任务，不会每次点击都新建下载。
import { useEffect, useState } from 'react';
import { installUpdateNative } from './updater';

const ACTIVE_STATES = ['pending', 'downloading', 'paused'];

const listeners = new Set();
let state = {
  state: 'idle',
  progress: 0,
  bytes: 0,
  total: 0,
  version: '',
  error: '',
  downloadId: null,
  speed: 0,
};
let pollTimer = null;
let installPromise = null;
let lastSample = { at: 0, bytes: 0 };

function isActive(s = state.state) {
  return ACTIVE_STATES.includes(s);
}

function emit() {
  const snap = { ...state };
  for (const fn of listeners) {
    try {
      fn(snap);
    } catch {
      /* ignore */
    }
  }
}

export function getUpdateDownloadState() {
  return { ...state };
}

export function subscribeUpdateDownload(fn) {
  listeners.add(fn);
  try {
    fn({ ...state });
  } catch {
    /* ignore */
  }
  return () => listeners.delete(fn);
}

export function useUpdateDownload() {
  const [snap, setSnap] = useState(getUpdateDownloadState);
  useEffect(() => {
    const unsub = subscribeUpdateDownload(setSnap);
    void refreshUpdateDownloadState();
    return unsub;
  }, []);
  return snap;
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function ensurePolling() {
  if (pollTimer) return;
  pollTimer = setInterval(async () => {
    try {
      const st = await window.api?.update?.getStatus?.();
      if (st) mergeStatus(st);
    } catch {
      /* ignore */
    }
  }, 700);
}

function mergeStatus(raw) {
  if (!raw || typeof raw !== 'object') return;
  const nextState = String(raw.state || 'idle');
  // 本地刚发起下载时，原生端偶尔还没完成落盘，先不要被 idle 覆盖掉 pending 状态
  if (nextState === 'idle' && isActive()) return;

  const total = Number(raw.total) || 0;
  const bytes = Number(raw.bytes) || 0;
  const progress = Number.isFinite(Number(raw.progress))
    ? Math.max(0, Math.min(1, Number(raw.progress)))
    : total > 0
      ? Math.min(1, bytes / total)
      : 0;

  const prev = state;
  const now = Date.now();
  let speed = 0;
  if (nextState === 'downloading' && bytes >= 0) {
    if (lastSample.at > 0 && now > lastSample.at && bytes >= lastSample.bytes) {
      const inst = ((bytes - lastSample.bytes) * 1000) / (now - lastSample.at);
      speed = prev.speed > 0 ? prev.speed * 0.55 + inst * 0.45 : inst;
    } else {
      speed = prev.speed || 0;
    }
    lastSample = { at: now, bytes };
  } else {
    lastSample = { at: 0, bytes: 0 };
  }
  state = {
    ...state,
    state: nextState,
    progress,
    bytes,
    total: total || state.total,
    version: raw.version || state.version || '',
    error: raw.error || (nextState === 'failed' ? prev.error || '下载失败，请稍后重试' : ''),
    downloadId: raw.downloadId != null ? raw.downloadId : state.downloadId,
    speed: nextState === 'downloading' ? Math.max(0, speed) : 0,
  };

  if (nextState === 'done' || nextState === 'failed') stopPolling();
  else if (isActive(nextState)) ensurePolling();

  emit();
}

export async function refreshUpdateDownloadState() {
  try {
    const st = await window.api?.update?.getStatus?.();
    if (st) mergeStatus(st);
  } catch {
    /* ignore */
  }
  return { ...state };
}

/**
 * 开始 / 复用更新下载。
 * - 同一版本正在下载或已下载完成：直接复用，不会重复调用原生 enqueue
 * - 同时多次点击：共享同一个 installPromise
 * - 状态写入模块级 state，页面切换/重开仍能同步显示进度
 */
export async function startUpdateDownload(info) {
  if (!info || !info.apkUrl) throw new Error('该版本暂未提供 Android 安装包');
  const ver = String(info.latestVersion || '').trim();

  // 先向原生端同步一次：App 重开 / 设置页重新进入时可能已经有一个下载任务
  await refreshUpdateDownloadState();

  if (state.version === ver && (isActive() || state.state === 'done')) {
    ensurePolling();
    return { ok: true, reused: true, downloadId: state.downloadId, state: { ...state } };
  }
  if (installPromise) return installPromise;

  state = {
    state: 'pending',
    progress: 0,
    bytes: 0,
    total: Number(info.size) || 0,
    version: ver,
    error: '',
    downloadId: null,
    speed: 0,
  };
  lastSample = { at: 0, bytes: 0 };
  emit();

  installPromise = (async () => {
    try {
      const res = await installUpdateNative(info);
      state = { ...state, downloadId: (res && res.downloadId) != null ? res.downloadId : state.downloadId };
      emit();
      await refreshUpdateDownloadState();
      ensurePolling();
      return res || { ok: true };
    } catch (e) {
      state = { ...state, state: 'failed', error: (e && e.message) || '启动下载失败' };
      emit();
      stopPolling();
      throw e;
    } finally {
      installPromise = null;
    }
  })();

  return installPromise;
}

export async function cancelUpdateDownload() {
  stopPolling();
  installPromise = null;
  try {
    const st = await window.api?.update?.cancel?.();
    if (st) mergeStatus(st);
  } catch {
    /* ignore */
  }
  state = { ...state, state: 'idle', progress: 0, bytes: 0, speed: 0, error: '', downloadId: null };
  lastSample = { at: 0, bytes: 0 };
  emit();
  return { ...state };
}