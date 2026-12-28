// 菲林放映室 · Android 手机版入口
// 1) 先识别设备性能档位（低配 / 中配 / 高配），再按档位加载后端与渲染层
// 2) 把原 TVBox 主进程 services 编译成的移动端桥接挂到 window.api
// 3) 再加载与桌面端完全同一套渲染层（src/main.jsx）
import '../src/styles/index.css';
import './mobile.css';
import { exitFullscreen, isFullscreen } from '../src/fullscreen';

const APP_VERSION = '1.2.34';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 输入法弹出时隐藏底部导航，避免底栏被 WebView 的 adjustResize 顶到键盘上方
function setupSoftKeyboardClass() {
  const root = document.documentElement;
  const editableSelector =
    'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="range"]):not([type="file"]), textarea, [contenteditable="true"]';
  const isEditable = (el) => !!(el && el.matches && el.matches(editableSelector));
  const measure = () => {
    const vv = window.visualViewport;
    const layout = window.innerHeight || 0;
    const visual = vv && vv.height ? vv.height : layout;
    return layout > 0 ? Math.min(layout, visual) : Math.max(layout, visual);
  };
  let baseH = measure();
  let sawShrink = false;
  let timer = 0;
  const apply = (open) => root.classList.toggle('is-keyboard-open', !!open);
  const check = () => {
    const active = isEditable(document.activeElement);
    const h = measure();
    const shrunk = baseH > 0 && baseH - h > Math.max(120, baseH * 0.17);
    if (shrunk) {
      sawShrink = true;
      apply(true);
      return;
    }
    if (!active) {
      apply(false);
      sawShrink = false;
      if (h > 0 && Math.abs(h - baseH) > 80) baseH = h;
      return;
    }
    // 输入框仍有焦点但视口已恢复（用户按返回键收起键盘）：恢复底栏
    if (sawShrink && baseH - h < 64) {
      apply(false);
      sawShrink = false;
    }
  };
  document.addEventListener(
    'focusin',
    (e) => {
      if (!isEditable(e.target)) return;
      clearTimeout(timer);
      apply(true);
      timer = setTimeout(check, 300);
    },
    true,
  );
  document.addEventListener(
    'focusout',
    () => {
      clearTimeout(timer);
      timer = setTimeout(check, 120);
    },
    true,
  );
  window.addEventListener('resize', check, { passive: true });
  window.addEventListener(
    'orientationchange',
    () => {
      setTimeout(() => {
        baseH = measure();
        check();
      }, 250);
    },
    { passive: true },
  );
  if (window.visualViewport) window.visualViewport.addEventListener('resize', check, { passive: true });
  // 点击输入框以外的区域时主动失焦，确保 adjustPan 机型也能收起底栏
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (!root.classList.contains('is-keyboard-open')) return;
      const active = document.activeElement;
      if (!isEditable(active)) return;
      const target = e.target;
      if (target === active || (target && active.contains && active.contains(target))) return;
      active.blur();
    },
    true,
  );
}

function nativePlugin(name) {
  try {
    const cap = window.Capacitor;
    if (!cap) return null;
    if (cap.Plugins && cap.Plugins[name]) return cap.Plugins[name];
    if (typeof cap.registerPlugin === 'function') return cap.registerPlugin(name);
  } catch {
    /* ignore */
  }
  return null;
}

function diagPlugin() {
  return nativePlugin('DeviceProfile');
}

let networkInfo = null;
async function refreshNetworkInfo() {
  try {
    const plugin = nativePlugin('Network');
    if (plugin && plugin.getInfo) {
      const res = await Promise.race([
        plugin.getInfo(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('network timeout')), 1500)),
      ]);
      if (res) {
        networkInfo = res;
        window.__FEILIN_NET__ = res;
        try {
          window.dispatchEvent(new CustomEvent('feilin:net', { detail: res }));
        } catch {
          /* ignore */
        }
      }
    }
  } catch {
    /* ignore */
  }
  return networkInfo;
}

function fallbackProfile() {
  try {
    const ua = navigator.userAgent || '';
    const chrome = /Chrome\/(\d+)/.exec(ua);
    const webViewMajor = chrome ? Number(chrome[1]) : 0;
    const memGb = Number(navigator.deviceMemory) || 0;
    const cores = Number(navigator.hardwareConcurrency) || 4;
    const android = /Android\s+([\d.]+)/.exec(ua);
    const androidVer = android ? Number(android[1]) : 0;
    let tier = 'high';
    if ((memGb > 0 && memGb <= 6) || cores <= 6 || (androidVer > 0 && androidVer <= 10) || (webViewMajor > 0 && webViewMajor < 80)) {
      tier = 'low';
    } else if ((memGb > 0 && memGb <= 8) || (androidVer > 0 && androidVer <= 11) || (webViewMajor > 0 && webViewMajor < 104)) {
      tier = 'mid';
    }
    return {
      tier,
      webViewMajor,
      cores,
      totalMemoryMb: Math.round(memGb * 1024),
      model: '',
      source: 'navigator',
    };
  } catch {
    return { tier: 'mid', webViewMajor: 0, cores: 4, totalMemoryMb: 0, model: '', source: 'fallback' };
  }
}

async function detectProfile() {
  if (window.__FEILIN_PROFILE__) return window.__FEILIN_PROFILE__;
  const isNative = (() => {
    try {
      const cap = window.Capacitor;
      return !!(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());
    } catch {
      return false;
    }
  })();

  if (isNative) {
    let plugin = null;
    for (let i = 0; i < 15; i++) {
      plugin = diagPlugin();
      if (plugin && plugin.getProfile) break;
      await sleep(40);
    }
    if (plugin && plugin.getProfile) {
      try {
        const res = await Promise.race([
          plugin.getProfile(),
          new Promise((_, reject) => setTimeout(() => reject(new Error('profile timeout')), 900)),
        ]);
        if (res) return res;
      } catch (err) {
        console.warn('[feilin-mobile] 读取设备档位失败，回退 navigator 判断', err);
      }
    }
  }
  return fallbackProfile();
}

function showUnsupportedWebView(profile) {
  const root = document.getElementById('root');
  if (!root) return;
  root.innerHTML =
    '<div style="padding:48px 24px;color:#f3e9d6;font-family:sans-serif;line-height:1.8;max-width:480px;margin:0 auto">' +
    '<h2 style="margin:0 0 12px">需要更新系统 WebView</h2>' +
    '<p style="color:#b9aec0;margin:0 0 16px">当前设备内置的 Android System WebView 版本过低' +
    (profile && profile.webViewMajor ? '（Chrome ' + profile.webViewMajor + '）' : '') +
    '，旧内核会无法启动或闪退。</p>' +
    '<p style="color:#f3e9d6;margin:0 0 8px">请在应用商店搜索并更新「Android System WebView」和「Chrome」，更新后重新打开本应用。</p>' +
    '<p style="color:#877d96;font-size:13px;margin-top:20px">设备：' +
    String((profile && profile.model) || '未知') +
    '</p></div>';
}

// 记录 JS 报错到原生日志，方便在「设置 → 关于与角色 → 运行诊断」里排查部分机型的问题
let jsErrorCount = 0;
function reportJsError(kind, message, source, stack) {
  if (jsErrorCount >= 20) return;
  jsErrorCount += 1;
  try {
    const p = diagPlugin();
    if (p && p.logJsError) {
      void p.logJsError({
        message: String(message || '').slice(0, 2000),
        source: `${kind}:${String(source || '').slice(0, 300)}`,
        stack: String(stack || '').slice(0, 4000),
      });
    }
  } catch {
    /* ignore */
  }
}

async function bootstrap() {
  const raw = await detectProfile();
  const profile = {
    tier: raw?.tier === 'low' || raw?.tier === 'mid' || raw?.tier === 'high' ? raw.tier : 'mid',
    totalMemoryMb: Number(raw?.totalMemoryMb) || 0,
    memoryClassMb: Number(raw?.memoryClassMb) || 0,
    isLowRamDevice: Boolean(raw?.isLowRamDevice),
    cores: Number(raw?.cores) || 4,
    sdkInt: Number(raw?.sdkInt) || 0,
    webViewMajor: Number(raw?.webViewMajor) || 0,
    safeMode: Boolean(raw?.safeMode),
    model: String(raw?.model || ''),
    source: raw?.source || 'native',
  };
  window.__FEILIN_PROFILE__ = profile;
  window.__FEILIN_LOW_END__ = profile.tier === 'low';
  window.__FEILIN_APP_VERSION__ = APP_VERSION;
  document.documentElement.dataset.tier = profile.tier;

  // 后台探测 IPv4/IPv6 可用性与延迟，结果挂到 window.__FEILIN_NET__ 供诊断与更新源使用
  void refreshNetworkInfo();

  // 极老 WebView（< Chrome 61）直接给升级提示，避免启动白屏 / 闪退
  if (profile.webViewMajor && profile.webViewMajor < 61) {
    showUnsupportedWebView(profile);
    return;
  }

  window.addEventListener('error', (e) => {
    reportJsError('error', e.message, `${e.filename || ''}:${e.lineno || 0}:${e.colno || 0}`, e.error && e.error.stack);
  });
  window.addEventListener('unhandledrejection', (e) => {
    const reason = e.reason;
    reportJsError('rejection', (reason && reason.message) || String(reason || 'unhandledrejection'), '', reason && reason.stack);
  });

  // 等设备档位确定后再加载后端（分类/搜索并发会读取 __FEILIN_LOW_END__）
  let mobileApi;
  try {
    ({ mobileApi } = await import('@orig-shims/api'));
  } catch (err) {
    console.error('[feilin-mobile] backend load failed', err);
    reportJsError('boot', 'backend load failed: ' + ((err && err.message) || err), '', err && err.stack);
    throw err;
  }

  window.api = {
    ...mobileApi,
    info: async () => {
      const info = await mobileApi.info();
      return { ...info, version: APP_VERSION, platform: 'android webview' };
    },
    update: {
      install: async (url, opts = {}) => {
        const plugin = nativePlugin('UpdateInstaller');
        if (!plugin || !plugin.install) throw new Error('当前环境不支持应用内安装');
        const res = await plugin.install({
          url,
          fallbackUrl: opts.fallbackUrl || '',
          urls: opts.downloadUrls || [],
          version: opts.version || '',
        });
        return res || { ok: true };
      },
      getStatus: async () => {
        try {
          const plugin = nativePlugin('UpdateInstaller');
          if (plugin && plugin.getStatus) return (await plugin.getStatus()) || { state: 'idle' };
        } catch {
          /* ignore */
        }
        return { state: 'idle', progress: 0 };
      },
      cancel: async () => {
        try {
          const plugin = nativePlugin('UpdateInstaller');
          if (plugin && plugin.cancel) return (await plugin.cancel()) || { state: 'idle' };
        } catch {
          /* ignore */
        }
        return { state: 'idle', progress: 0 };
      },
    },
    network: {
      getInfo: async () => networkInfo || (await refreshNetworkInfo()),
      refresh: async () => refreshNetworkInfo(),
      setPreferIpv4: async (preferIpv4) => {
        try {
          const plugin = nativePlugin('Network');
          if (plugin && plugin.setPreferIpv4) {
            const res = await plugin.setPreferIpv4({ preferIpv4: !!preferIpv4 });
            await refreshNetworkInfo();
            return res || { ok: true };
          }
        } catch {
          /* ignore */
        }
        return { ok: false };
      },
    },
    screenshot: {
      saveImage: async (base64, filename) => {
        const plugin = nativePlugin('Screenshot');
        if (!plugin || !plugin.saveImage) throw new Error('当前环境不支持截屏保存');
        return await plugin.saveImage({ base64, filename: filename || '' });
      },
      captureScreen: async () => {
        const plugin = nativePlugin('Screenshot');
        if (!plugin || !plugin.captureScreen) throw new Error('当前环境不支持截屏保存');
        return await plugin.captureScreen();
      },
    },
    diagnostics: {
      getProfile: async () => profile,
      readCrashLog: async () => {
        try {
          const p = diagPlugin();
          if (p && p.readCrashLog) return await p.readCrashLog();
        } catch {
          /* ignore */
        }
        return { log: '', device: profile.model || '' };
      },
      clearCrashLog: async () => {
        try {
          const p = diagPlugin();
          if (p && p.clearCrashLog) return await p.clearCrashLog();
        } catch {
          /* ignore */
        }
        return true;
      },
    },
  };
  window.__TVBOX_MOBILE__ = true;
  document.documentElement.dataset.mobile = 'true';
  setupSoftKeyboardClass();

  // 系统返回键：
  //   1) 原生全屏退出（FullscreenPlugin）
  //   2) 渲染层的真实导航逻辑（关弹层/抽屉/菜单 → 播放页回详情 → 应用内导航栈 → 逻辑父级 → 首页二次确认退出）
  //   3) 兜底才交给浏览器历史
  window.__TVBOX_BACK__ = () => {
    // 横屏全屏中：返回键先退出全屏（恢复竖屏 + 系统栏），不直接回上一页
    if (isFullscreen()) {
      void exitFullscreen();
      return 'handled';
    }
    if (typeof window.__TVBOX_EXIT_FULLSCREEN__ === 'function' && window.__TVBOX_EXIT_FULLSCREEN__()) {
      return 'handled';
    }
    if (typeof window.__FEILIN_BACK__ === 'function') {
      try {
        const r = window.__FEILIN_BACK__();
        return r === 'exit' ? 'exit' : 'handled';
      } catch (err) {
        console.error('[feilin-mobile] back handler error', err);
      }
    }
    const canGoBack = window.history.length > 1;
    if (canGoBack) {
      window.history.back();
      return 'handled';
    }
    return 'exit';
  };

  // 等桥接挂载完成后再启动 React 界面
  await import('../src/main.jsx');
}

bootstrap().catch((err) => {
  console.error('[feilin-mobile] boot failed', err);
  reportJsError('boot', 'boot failed: ' + ((err && err.message) || err), '', err && err.stack);
  const root = document.getElementById('root');
  if (root) {
    root.innerHTML =
      '<div style="padding:40px 24px;color:#f3e9d6;font-family:sans-serif;line-height:1.7"><h2>菲林放映室启动失败</h2><pre style="white-space:pre-wrap;color:#ffb224">' +
      String((err && err.stack) || err) +
      '</pre></div>';
  }
});