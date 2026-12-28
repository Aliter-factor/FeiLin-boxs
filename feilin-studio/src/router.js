import { useEffect, useState } from 'react';

export function parseHash(raw) {
  const hash = String(raw || '').replace(/^#/, '') || '/';
  const [pathPart, queryPart = ''] = hash.split('?');
  const segments = pathPart.split('/').filter(Boolean).map((s) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  });
  const query = {};
  for (const pair of queryPart.split('&')) {
    if (!pair) continue;
    const i = pair.indexOf('=');
    const k = decodeURIComponent(i < 0 ? pair : pair.slice(0, i));
    const v = i < 0 ? '' : decodeURIComponent(pair.slice(i + 1).replace(/\+/g, ' '));
    query[k] = v;
  }
  return { path: '/' + segments.join('/'), segments, query, raw: hash };
}

/* ------------------------------------------------------------------ *
 * 应用内导航栈 + 返回拦截器
 * 手机返回键 / 标题栏后退 / 详情页返回全部走 smartBack()，
 * 不再简单地 history.back()。
 * ------------------------------------------------------------------ */

const STACK_KEY = 'feilin:navStack';
const STACK_MAX = 40;

function readStack() {
  try {
    const arr = JSON.parse(sessionStorage.getItem(STACK_KEY) || '[]');
    return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string').slice(-STACK_MAX) : [];
  } catch {
    return [];
  }
}

let stack = readStack();
const backHandlers = [];

function saveStack() {
  try {
    sessionStorage.setItem(STACK_KEY, JSON.stringify(stack));
  } catch {
    /* ignore */
  }
  try {
    window.dispatchEvent(new Event('feilin:navstack'));
  } catch {
    /* ignore */
  }
}

export function navStackSize() {
  return stack.length;
}

function currentRouteString() {
  return String(location.hash || '#/').replace(/^#/, '') || '/';
}

function cleanRoute(to) {
  const s = String(to || '/');
  return s.startsWith('/') ? s : '/' + s;
}

/** 注册一个返回拦截器（弹层、抽屉、菜单打开时注册），返回 true 表示已消费本次返回 */
export function registerBackHandler(fn) {
  if (typeof fn !== 'function') return () => {};
  backHandlers.push(fn);
  return () => {
    const i = backHandlers.indexOf(fn);
    if (i >= 0) backHandlers.splice(i, 1);
  };
}

export function runBackHandlers() {
  for (let i = backHandlers.length - 1; i >= 0; i--) {
    try {
      if (backHandlers[i]() === true) return true;
    } catch {
      /* ignore broken handler */
    }
  }
  return false;
}

export function navigate(to, { replace = false, back = false } = {}) {
  const dest = cleanRoute(to);
  const target = '#' + dest;
  const cur = currentRouteString();
  if (replace) {
    const url = location.pathname + location.search + target;
    history.replaceState(null, '', url);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else {
    if (!back && cur !== dest) {
      if (stack[stack.length - 1] !== cur) stack.push(cur);
      if (stack.length > STACK_MAX) stack = stack.slice(-STACK_MAX);
      saveStack();
    }
    location.hash = target;
  }
}

/** 逻辑父级：没有应用内栈可退时，按信息层级回退而不是直接退出 */
function parentOf(path) {
  const seg = String(path || '/').split('/').filter(Boolean);
  const root = '/' + (seg[0] || '');
  if (path === '/') return null;
  if (root === '/settings') return seg[1] ? '/settings' : '/';
  if (root === '/detail') return '/';
  if (root === '/watch') return seg[1] && seg[2] ? `/detail/${encodeURIComponent(seg[1])}/${encodeURIComponent(seg[2])}` : '/';
  return '/';
}

/**
 * 真实返回逻辑：
 *  1) 先让已打开的弹层 / 抽屉 / 菜单消费（返回拦截器）
 *  2) 播放页 → 回本片详情页
 *  3) 有应用内导航栈 → 弹栈回到上一页（恢复筛选、搜索词等状态）
 *  4) 没有栈 → 回到逻辑父级（设置子页 → 设置 → 首页；其余 tab 根页 → 首页）
 *  5) 已在首页 → 返回 'exit'（手机端由调用方决定二次确认退出）
 */
export function smartBack() {
  if (runBackHandlers()) return 'handled';
  const cur = parseHash(location.hash);
  if (cur.segments[0] === 'watch') {
    const detailPath = `/detail/${encodeURIComponent(cur.segments[1] || '')}/${encodeURIComponent(cur.segments[2] || '')}`;
    const prev = stack[stack.length - 1];
    if (prev && prev.split('?')[0] === detailPath) {
      stack.pop();
      saveStack();
      navigate(prev, { back: true });
    } else {
      navigate(detailPath, { replace: true });
    }
    return 'handled';
  }
  if (stack.length) {
    const prev = stack.pop();
    saveStack();
    navigate(prev, { back: true });
    return 'handled';
  }
  const parent = parentOf(cur.path);
  if (parent && parent !== cur.path) {
    navigate(parent, { back: true });
    return 'handled';
  }
  return 'exit';
}

export function buildQuery(query) {
  const parts = [];
  for (const [k, v] of Object.entries(query || {})) {
    if (v === undefined || v === null || v === '') continue;
    parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  }
  return parts.join('&');
}

export function hrefOf(path, query) {
  const q = buildQuery(query);
  return q ? `${path}?${q}` : path;
}

export function useRoute() {
  const [route, setRoute] = useState(() => parseHash(location.hash));
  useEffect(() => {
    const onChange = () => setRoute(parseHash(location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}

export function goBack(fallback = '/') {
  if (smartBack() === 'exit' && fallback) navigate(fallback, { replace: true });
}