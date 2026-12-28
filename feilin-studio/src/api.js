// Thin wrapper over the preload bridge. Every call goes to the real main process.
export const api = window.api;

export const bridge = {
  settings: {
    get: () => api.settings.get(),
    set: (patch) => api.settings.set(patch),
  },
  win: api.win || {
    minimize: () => {},
    toggleMaximize: () => Promise.resolve(false),
    close: () => {},
    isMaximized: () => Promise.resolve(false),
    onMaximizeChange: () => () => {},
  },
};

export function errorText(err) {
  if (!err) return '未知错误';
  const msg = err.message || String(err);
  // Electron wraps IPC errors with "Error invoking remote method 'x': Error: ..."
  const clean = msg.replace(/^Error invoking remote method '[^']+':\s*/i, '').replace(/^Error:\s*/i, '');
  // 把底层网络异常翻译成看得懂的中文，原始信息仍保留在括号里方便排查
  const map = [
    [/fetch failed/i, '片源没有响应，可能是网络超时或接口暂时不可用'],
    [/ENOTFOUND|EAI_AGAIN|getaddrinfo/i, '域名解析失败，片源地址可能已经失效'],
    [/ECONNREFUSED/i, '连接被片源拒绝，接口可能已下线'],
    [/ECONNRESET|socket hang up/i, '连接被片源中断'],
    [/\b(abort|timeout|timed out)\b/i, '请求超时，片源响应太慢'],
  ];
  for (const [re, text] of map) {
    if (re.test(clean)) return `${text}（${clean}）`;
  }
  return clean;
}