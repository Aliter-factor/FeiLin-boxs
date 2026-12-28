// 投屏桥接（DLNA / UPnP MediaRenderer）：
// - 桌面 Electron：走 preload 暴露的 window.api.cast（主进程 node:dgram SSDP + SOAP）
// - 手机壳（Capacitor）：走原生 CastPlugin（Java DatagramSocket SSDP + HttpURLConnection SOAP）
// - 普通浏览器预览：两边都拿不到，返回「当前环境不支持投屏」

function capCast() {
  try {
    const cap = window.Capacitor;
    if (!cap) return null;
    if (cap.Plugins && cap.Plugins.Cast) return cap.Plugins.Cast;
    if (typeof cap.registerPlugin === 'function' && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform()) {
      return cap.registerPlugin('Cast');
    }
  } catch {
    /* ignore */
  }
  return null;
}

function bridge() {
  const api = typeof window !== 'undefined' ? window.api : null;
  if (api && api.cast && typeof api.cast.discover === 'function') return api.cast;
  const p = capCast();
  if (p && typeof p.discover === 'function') {
    return {
      discover: (o) => p.discover(o || {}),
      play: (input) => p.play(input),
      stop: (input) => p.stop(input),
    };
  }
  return null;
}

export function isCastSupported() {
  return !!bridge();
}

function normalizeDiscover(res) {
  if (!res) return { ok: false, devices: [], error: '没有收到投屏设备的响应' };
  if (Array.isArray(res)) return { ok: true, devices: res, error: '' };
  return {
    ok: res.ok !== false,
    devices: Array.isArray(res.devices) ? res.devices : [],
    error: res.error || '',
  };
}

export async function castDiscover(options = {}) {
  const b = bridge();
  if (!b) return { ok: false, devices: [], error: '当前环境不支持投屏' };
  try {
    return normalizeDiscover(await b.discover(options));
  } catch (err) {
    return { ok: false, devices: [], error: String((err && err.message) || err || '搜索失败') };
  }
}

export async function castPlay({ device, url, title }) {
  const b = bridge();
  if (!b) return { ok: false, error: '当前环境不支持投屏' };
  try {
    const res = await b.play({
      device,
      controlUrl: device && device.controlUrl,
      serviceType: device && device.serviceType,
      url,
      title,
    });
    if (res == null) return { ok: false, error: '电视没有响应' };
    if (typeof res === 'boolean') return { ok: res, error: res ? '' : '投屏失败' };
    return { ok: res.ok !== false, error: res.error || '' };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err || '投屏失败') };
  }
}

export async function castStop(device) {
  const b = bridge();
  if (!b) return;
  try {
    await b.stop({ device, controlUrl: device && device.controlUrl, serviceType: device && device.serviceType });
  } catch {
    /* ignore */
  }
}