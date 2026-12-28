// 设备性能分级：由 Android 原生 DeviceProfile 插件在启动时写入 window.__FEILIN_PROFILE__，
// 浏览器预览 / 桌面端没有该对象时自动回退到保守算法；桌面端始终按高配处理。
function readFallback() {
  const isMobile = typeof document !== 'undefined' && document.documentElement.dataset.mobile === 'true';
  if (!isMobile) return { tier: 'high', webViewMajor: 0, cores: 8, totalMemoryMb: 0 };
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
    return { tier, webViewMajor, cores, totalMemoryMb: Math.round(memGb * 1024) };
  } catch {
    return { tier: 'mid', webViewMajor: 0, cores: 4, totalMemoryMb: 0 };
  }
}

export const DEVICE_PROFILE =
  typeof window !== 'undefined' && window.__FEILIN_PROFILE__ ? window.__FEILIN_PROFILE__ : readFallback();

export const TIER = DEVICE_PROFILE.tier || 'high';
export const IS_LOW_TIER = TIER === 'low';
export const IS_MID_TIER = TIER === 'mid';
export const IS_MOBILE_TIER = typeof document !== 'undefined' && document.documentElement.dataset.mobile === 'true';