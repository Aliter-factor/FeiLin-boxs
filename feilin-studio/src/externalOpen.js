// 桌面端外部视频打开：本地文件 → 内置播放页（/local?path=&src=&name=）
import { api } from './api';
import { hrefOf, navigate } from './router';

export function localRouteForVideo(video) {
  return hrefOf('/local', {
    path: video?.path || '',
    src: video?.url || '',
    name: video?.name || '',
  });
}

let openSeq = 0;
const openListeners = new Set();

/** 每次打开本地视频都会递增序号并通知订阅者：即便还在播放同一个文件，也能从头重放 */
export function subscribeLocalOpen(fn) {
  openListeners.add(fn);
  return () => openListeners.delete(fn);
}

export function getLocalOpenSeq() {
  return openSeq;
}

export function openLocalVideos(list, toast) {
  const items = Array.isArray(list) ? list.filter((v) => v && (v.url || v.path)) : [];
  if (!items.length) return false;
  openSeq += 1;
  for (const fn of openListeners) {
    try {
      fn(items[0], items, openSeq);
    } catch {
      /* ignore */
    }
  }
  navigate(localRouteForVideo(items[0]));
  if (items.length > 1 && toast) {
    toast(`已开始播放第 1 个视频，其余 ${items.length - 1} 个未加入播放队列`, 'info');
  }
  return true;
}

export async function pickAndOpenLocalVideos(toast) {
  const ex = typeof window !== 'undefined' ? window.api?.external : null;
  if (!ex?.pick) return false;
  try {
    const list = await ex.pick();
    if (!list || !list.length) return false;
    return openLocalVideos(list, toast);
  } catch (err) {
    toast?.('打开本地视频失败：' + (err?.message || err), 'error');
    return false;
  }
}