import React from 'react';
import { api } from '../api';

/**
 * 无边框窗口（关闭了原生 thickFrame 以消除 Windows 11 顶部白边）下的 8 向拖拽缩放热区。
 * 按下后由主进程轮询系统光标位置实时 setBounds，松手结束并写回窗口尺寸。
 */
const EDGES = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

export function WindowResizeHandles() {
  if (typeof api?.win?.beginResize !== 'function') return null;
  const start = (edge) => (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    api.win.beginResize(edge);
  };
  const end = () => {
    api.win.endResize?.();
  };
  return EDGES.map((edge) => (
    <div
      key={edge}
      className={`win-resize win-resize-${edge}`}
      onPointerDown={start(edge)}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
    />
  ));
}