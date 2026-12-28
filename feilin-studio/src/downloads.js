// 全局剧集下载队列
// - 支持从详情页批量选择多集后顺序下载，跨页面持续运行并同步进度
// - 下载产物写入离线缓存 IndexedDB（offline.js），可在「我的片库 → 下载」里离线播放
// - 队列元数据持久化到 localStorage，应用重开后保留已完成/失败记录（进行中的任务会标记为中断可重试）

import { useEffect, useState } from 'react';
import { api } from './api';
import { deleteOfflineItem, downloadOffline, findOfflineItem, isHlsUrl, listOfflineItems, makeOfflineId } from './offline';

const LS_KEY = 'feilin_download_tasks_v1';

let tasks = [];
let loaded = false;
let running = false;
let currentKey = '';
let currentAbort = null;
let emitTimer = null;
let snapshot = { tasks: [], activeCount: 0 };
const listeners = new Set();

function isActiveStatus(status) {
  return status === 'queued' || status === 'resolving' || status === 'downloading';
}

function cloneTasks() {
  return tasks.map((t) => ({ ...t }));
}

function buildSnapshot() {
  const list = cloneTasks();
  return { tasks: list, activeCount: list.filter((t) => isActiveStatus(t.status)).length };
}

function emitNow() {
  if (emitTimer) {
    clearTimeout(emitTimer);
    emitTimer = null;
  }
  snapshot = buildSnapshot();
  for (const fn of listeners) {
    try {
      fn(snapshot);
    } catch {
      /* ignore */
    }
  }
}

function emitSoon() {
  if (emitTimer) return;
  emitTimer = setTimeout(() => {
    emitTimer = null;
    emitNow();
  }, 120);
}

function save() {
  try {
    const slim = tasks.map((t) => ({ ...t }));
    localStorage.setItem(LS_KEY, JSON.stringify(slim));
  } catch {
    /* ignore */
  }
}

function ensureLoaded() {
  if (loaded) return;
  loaded = true;
  try {
    const raw = localStorage.getItem(LS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) {
      tasks = parsed
        .filter((t) => t && t.key)
        .map((t) => {
          if (isActiveStatus(t.status)) {
            return { ...t, status: 'error', percent: 0, phase: '已中断', detail: '', error: '上次下载中断，可点击重试' };
          }
          return t;
        });
    }
  } catch {
    tasks = [];
  }
  // 清理已完成但离线文件已被删除的陈旧记录
  void listOfflineItems()
    .then((items) => {
      const ids = new Set((items || []).map((it) => it.id));
      let changed = false;
      tasks = tasks.filter((t) => {
        if (t.status === 'done' && !ids.has(t.id)) {
          changed = true;
          return false;
        }
        return true;
      });
      if (changed) {
        save();
        emitNow();
      }
    })
    .catch(() => {});
}

function findTask(key) {
  return tasks.find((t) => t.key === key);
}

function dispatchOfflineChanged() {
  try {
    window.dispatchEvent(new CustomEvent('feilin:offline'));
  } catch {
    /* ignore */
  }
}

async function runTask(task) {
  currentKey = task.key;
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  currentAbort = ctrl;
  let removed = false;
  const isRemoved = () => !findTask(task.key);
  try {
    Object.assign(task, { status: 'resolving', percent: 0.01, phase: '解析播放地址', detail: '', error: '', bytes: 0 });
    emitNow();
    // 已下载过（例如重复入队）直接标记完成
    const existing = await findOfflineItem({
      sourceKey: task.siteKey,
      detailId: task.vodId,
      episodeIndex: task.episodeIndex,
      lineIndex: task.lineIndex,
    });
    if (isRemoved()) {
      removed = true;
      return;
    }
    if (existing) {
      Object.assign(task, { status: 'done', percent: 1, phase: '完成', detail: '', size: existing.size || 0, bytes: existing.size || 0, error: '', updatedAt: Date.now() });
      save();
      emitNow();
      return;
    }
    const res = await api.parse.resolve(task.episodeUrl, {});
    if (isRemoved()) {
      removed = true;
      return;
    }
    if (!res || !res.ok || !res.url) throw new Error((res && res.error) || '解析接口没有返回可下载地址');
    const playUrl = res.url;
    const kind = isHlsUrl(playUrl) ? 'hls' : 'mp4';
    Object.assign(task, { status: 'downloading', percent: 0.02, phase: kind === 'hls' ? '读取播放列表' : '连接视频源', detail: '', error: '' });
    emitNow();
    const meta = await downloadOffline(
      {
        id: task.id,
        url: playUrl,
        kind,
        title: task.title || '未命名影片',
        poster: task.poster || '',
        sourceName: task.lineName || task.siteName || '',
        meta: {
          sourceKey: task.siteKey,
          detailId: task.vodId,
          lineIndex: task.lineIndex,
          episodeIndex: task.episodeIndex,
          episodeName: task.episodeName,
        },
      },
      (p) => {
        if (isRemoved()) return;
        task.status = 'downloading';
        task.percent = p.percent || 0;
        task.phase = p.phase || '下载中';
        task.detail = p.detail || '';
        task.bytes = p.bytes || 0;
        emitSoon();
      },
      ctrl ? ctrl.signal : undefined
    );
    if (isRemoved()) {
      removed = true;
      // 任务已被取消但刚好下完：清理产物
      try {
        await deleteOfflineItem(task.id);
      } catch {
        /* ignore */
      }
      return;
    }
    Object.assign(task, {
      status: 'done',
      percent: 1,
      phase: '完成',
      detail: '',
      size: meta.size || 0,
      bytes: meta.size || 0,
      segments: meta.segments || 0,
      error: '',
      updatedAt: Date.now(),
    });
    save();
    emitNow();
    dispatchOfflineChanged();
  } catch (err) {
    if (removed || isRemoved() || (ctrl && ctrl.signal && ctrl.signal.aborted)) {
      if (!isRemoved()) {
        tasks = tasks.filter((t) => t.key !== task.key);
        save();
        emitNow();
      }
      return;
    }
    const msg = (err && err.message) || '下载失败';
    Object.assign(task, { status: 'error', percent: 0, error: msg, phase: '下载失败', detail: '' });
    save();
    emitNow();
  } finally {
    if (currentKey === task.key) {
      currentKey = '';
      currentAbort = null;
    }
  }
}

async function kick() {
  if (running) return;
  running = true;
  try {
    for (;;) {
      const next = tasks.find((t) => t.status === 'queued');
      if (!next) break;
      await runTask(next);
    }
  } finally {
    running = false;
    emitNow();
  }
}

function makeKey(siteKey, vodId, lineIndex, episodeIndex) {
  return `${siteKey || ''}|${vodId || ''}|${lineIndex}|${episodeIndex}`;
}

function makeItemId(siteKey, vodId, lineIndex, episodeIndex, episodeUrl) {
  return makeOfflineId(`${siteKey || ''}|${vodId || ''}|${lineIndex}|${episodeIndex}|${episodeUrl || ''}`);
}

/**
 * 将多集加入全局下载队列。重复点击同一集会复用已有任务。
 * @param {object} ctx { siteKey, siteName, vodId, title, poster, lineIndex, lineName }
 * @param {Array<{index:number,name:string,url:string}>} episodes
 * @returns {{added:number, skipped:number}}
 */
export function enqueueEpisodeDownloads(ctx, episodes) {
  ensureLoaded();
  let added = 0;
  let skipped = 0;
  const now = Date.now();
  for (const ep of episodes || []) {
    if (!ep || !ep.url) {
      skipped++;
      continue;
    }
    const key = makeKey(ctx.siteKey, ctx.vodId, ctx.lineIndex, ep.index);
    const prev = findTask(key);
    if (prev) {
      if (isActiveStatus(prev.status) || prev.status === 'done') {
        skipped++;
        continue;
      }
      // 失败/中断：重新排队
      Object.assign(prev, {
        status: 'queued',
        percent: 0,
        phase: '排队中',
        detail: '',
        bytes: 0,
        error: '',
        episodeUrl: ep.url,
        episodeName: ep.name || prev.episodeName,
        updatedAt: now,
      });
      added++;
      continue;
    }
    tasks.push({
      key,
      id: makeItemId(ctx.siteKey, ctx.vodId, ctx.lineIndex, ep.index, ep.url),
      siteKey: ctx.siteKey || '',
      siteName: ctx.siteName || '',
      vodId: String(ctx.vodId || ''),
      title: ctx.title || '',
      poster: ctx.poster || '',
      lineIndex: Number(ctx.lineIndex) || 0,
      lineName: ctx.lineName || '',
      episodeIndex: Number(ep.index),
      episodeIndexZero: Number(ep.index),
      episodeName: ep.name || `第 ${Number(ep.index) + 1} 集`,
      episodeUrl: ep.url,
      status: 'queued',
      percent: 0,
      phase: '排队中',
      detail: '',
      bytes: 0,
      size: 0,
      error: '',
      createdAt: now,
      updatedAt: now,
    });
    added++;
  }
  if (added > 0) {
    save();
    emitNow();
    void kick();
  }
  return { added, skipped };
}

export function retryDownloadTask(key) {
  ensureLoaded();
  const t = findTask(key);
  if (!t || isActiveStatus(t.status)) return false;
  Object.assign(t, { status: 'queued', percent: 0, phase: '排队中', detail: '', bytes: 0, error: '', updatedAt: Date.now() });
  save();
  emitNow();
  void kick();
  return true;
}

export function cancelDownloadTask(key) {
  ensureLoaded();
  const t = findTask(key);
  if (!t) return;
  if (t.key === currentKey && currentAbort) {
    // 先从列表移除，再中止；runTask 捕获后不会写回错误状态
    tasks = tasks.filter((x) => x.key !== key);
    save();
    emitNow();
    try {
      currentAbort.abort();
    } catch {
      /* ignore */
    }
    return;
  }
  if (isActiveStatus(t.status) || t.status === 'error') {
    tasks = tasks.filter((x) => x.key !== key);
    save();
    emitNow();
  }
}

export function cancelAllDownloadTasks() {
  ensureLoaded();
  const keys = tasks.filter((t) => isActiveStatus(t.status)).map((t) => t.key);
  const current = currentKey;
  tasks = tasks.filter((t) => !isActiveStatus(t.status));
  save();
  emitNow();
  if (current && currentAbort) {
    try {
      currentAbort.abort();
    } catch {
      /* ignore */
    }
  }
  return keys.length;
}

export function forgetDownloadTaskByItemId(itemId) {
  ensureLoaded();
  if (!itemId) return;
  const before = tasks.length;
  tasks = tasks.filter((t) => t.id !== itemId);
  if (tasks.length !== before) {
    save();
    emitNow();
  }
}

export function getDownloadSnapshot() {
  ensureLoaded();
  return snapshot;
}

export function subscribeDownloads(fn) {
  ensureLoaded();
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useDownloads() {
  const [snap, setSnap] = useState(() => getDownloadSnapshot());
  useEffect(() => {
    setSnap(getDownloadSnapshot());
    return subscribeDownloads(setSnap);
  }, []);
  return snap;
}