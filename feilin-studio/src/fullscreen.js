// 全屏桥接：播放器 / 直播页「横屏全屏」在不同宿主里的统一入口。
//
// - Android 壳（Capacitor）：DOM Fullscreen API 会被 WebView 吞掉（不转屏、不隐藏系统栏），
//   所以走原生 FullscreenPlugin：锁定横屏 + 隐藏状态栏和导航栏（沉浸式），退出时恢复竖屏与系统栏。
// - 桌面 Electron / 普通浏览器：继续用 DOM Fullscreen API，行为与之前一致。
//
// 同时导出 isFullscreen() / onFullscreenChange()，让 React 组件用同一套状态判断；
// 并在 window 上挂 __TVBOX_EXIT_FULLSCREEN__，给手机端系统返回键优先「退全屏」。

let nativeActive = false;
const listeners = new Set();

function isNativePlatform() {
  try {
    const cap = window.Capacitor;
    return !!(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());
  } catch {
    return false;
  }
}

function nativePlugin() {
  try {
    const cap = window.Capacitor;
    if (!cap) return null;
    if (cap.Plugins && cap.Plugins.Fullscreen) return cap.Plugins.Fullscreen;
    if (typeof cap.registerPlugin === 'function') return cap.registerPlugin('Fullscreen');
  } catch {
    /* ignore */
  }
  return null;
}

export function isNativeFullscreenSupported() {
  return isNativePlatform() && !!nativePlugin();
}

export function isFullscreen() {
  if (nativeActive) return true;
  try {
    return !!(typeof document !== 'undefined' && document.fullscreenElement);
  } catch {
    return false;
  }
}

function emit() {
  const active = isFullscreen();
  try {
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.dataset.fs = active ? 'true' : 'false';
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('tvbox:fullscreenchange', { detail: { active } }));
    }
  } catch {
    /* ignore */
  }
  listeners.forEach((cb) => {
    try {
      cb(active);
    } catch {
      /* ignore */
    }
  });
}

export function onFullscreenChange(cb) {
  listeners.add(cb);
  const onDom = () => cb(isFullscreen());
  if (typeof document !== 'undefined') document.addEventListener('fullscreenchange', onDom);
  return () => {
    listeners.delete(cb);
    if (typeof document !== 'undefined') document.removeEventListener('fullscreenchange', onDom);
  };
}

/**
 * 进入全屏。
 * @param {Element|null} el 桌面 / 浏览器下要全屏的元素（原生平台忽略）
 * @param {{ landscape?: boolean }} [opts] 原生平台是否锁横屏，默认 true
 */
export async function enterFullscreen(el, opts = {}) {
  const landscape = opts.landscape !== false;
  if (isNativePlatform()) {
    const plugin = nativePlugin();
    if (plugin && typeof plugin.enter === 'function') {
      try {
        await plugin.enter({ landscape });
        nativeActive = true;
        emit();
        return true;
      } catch (err) {
        console.warn('[fullscreen] 原生全屏失败，退回普通模式', err);
      }
    }
    return false;
  }
  const target = el || (typeof document !== 'undefined' ? document.documentElement : null);
  try {
    if (target && typeof target.requestFullscreen === 'function') {
      await target.requestFullscreen({ navigationUI: 'hide' });
      emit();
      return true;
    }
  } catch (err) {
    console.warn('[fullscreen] requestFullscreen failed', err);
  }
  return false;
}

export async function exitFullscreen() {
  if (isNativePlatform() || nativeActive) {
    const plugin = nativePlugin();
    if (plugin && typeof plugin.exit === 'function') {
      try {
        await plugin.exit();
      } catch (err) {
        console.warn('[fullscreen] 原生退出全屏失败', err);
      }
    }
    if (nativeActive) nativeActive = false;
  }
  try {
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      await document.exitFullscreen();
    }
  } catch {
    /* ignore */
  }
  emit();
}

export function toggleFullscreen(el, opts) {
  return isFullscreen() ? exitFullscreen() : enterFullscreen(el, opts);
}

// 手机端系统返回键：window.__TVBOX_BACK__ 先问这里，全屏中就先退全屏
if (typeof window !== 'undefined') {
  window.__TVBOX_EXIT_FULLSCREEN__ = () => {
    if (!isFullscreen()) return false;
    void exitFullscreen();
    return true;
  };
}