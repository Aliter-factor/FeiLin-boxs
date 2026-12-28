// 安卓壳（CapacitorHttp 开启）下，GET 请求会被 native-bridge 改写成
//   https://localhost/_capacitor_http_interceptor_?u=<原地址>
// 而 hls.js 拿 xhr.responseURL 当「m3u8 里相对地址」的解析基准
// （子清单、#EXT-X-KEY 的 enc.key、相对路径的 ts 分片都会按它拼）。
// 不改回来的话，相对地址会拼到 localhost 上 → 404 → keyLoadError / levelLoadError / fragLoadError。
// 这里通过 hls.js 的 xhrSetup（open 之前调用）把 responseURL 还原成原始请求地址。

function originalUrlOf(real) {
  if (!real) return '';
  if (real.indexOf('_capacitor_http_interceptor_') === -1) return '';
  try {
    return new URL(real).searchParams.get('u') || '';
  } catch {
    return '';
  }
}

/** 装到 hls.js 的 config.xhrSetup 上即可，桌面端不受影响（responseURL 里没有拦截器前缀） */
export function capacitorXhrSetup(xhr) {
  try {
    const proto = Object.getPrototypeOf(xhr);
    const desc =
      Object.getOwnPropertyDescriptor(proto, 'responseURL') ||
      Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, 'responseURL');
    if (!desc || typeof desc.get !== 'function') return;
    Object.defineProperty(xhr, 'responseURL', {
      configurable: true,
      enumerable: true,
      get() {
        let real = '';
        try {
          real = desc.get.call(xhr);
        } catch {
          real = '';
        }
        return originalUrlOf(real) || real;
      },
    });
  } catch {
    /* ignore */
  }
}