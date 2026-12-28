// 手机版标记：mobile/main.jsx 在动态加载渲染层之前写入 <html data-mobile="true">
export const IS_MOBILE =
  typeof document !== 'undefined' && document.documentElement.dataset.mobile === 'true';