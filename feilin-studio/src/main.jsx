import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { useApp } from './store';
import { navigate, useRoute } from './router';
import { Shell } from './components/Shell';
import { WindowResizeHandles } from './components/WindowResize';
import { Icon, Logo } from './icons';
import Home from './pages/Home';
import Search from './pages/Search';
import Browse from './pages/Browse';
import Detail from './pages/Detail';
import Player from './pages/Player';
import Live from './pages/Live';
import Library from './pages/Library';
import Settings from './pages/Settings';
import { getLocalOpenSeq, openLocalVideos, subscribeLocalOpen } from './externalOpen';

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidCatch(error, info) {
    console.error('[feilin] render error', error, info);
  }
  render() {
    if (this.state.error) {
      return (
        <div className="crash">
          <div className="crash-card">
            <Logo size={52} />
            <h1>放映机卡带啦</h1>
            <p>界面在渲染时遇到了一个没预料到的错误。可以回到首页重新开始，或者重载整个界面。</p>
            <pre>{String(this.state.error?.message || this.state.error)}</pre>
            <div className="crash-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  this.setState({ error: null });
                  navigate('/');
                }}
              >
                <Icon name="home" size={15} /> 回到首页
              </button>
              <button type="button" className="btn btn-soft" onClick={() => location.reload()}>
                <Icon name="refresh" size={15} /> 重载界面
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function BootScreen({ error }) {
  return (
    <div className="boot">
      <div className="boot-reel">
        <Logo size={64} />
      </div>
      <h1>菲林放映室</h1>
      {error ? (
        <>
          <p className="boot-err">启动时读取设置失败：{error}</p>
          <button type="button" className="btn btn-soft" onClick={() => location.reload()}>
            重新载入
          </button>
        </>
      ) : (
        <p>正在点亮放映机…</p>
      )}
    </div>
  );
}

function isWatch(route) {
  return route.segments[0] === 'watch' || route.segments[0] === 'offline' || route.segments[0] === 'local';
}

function App() {
  const route = useRoute();
  const ready = useApp((s) => s.ready);
  const boot = useApp((s) => s.boot);
  const toast = useApp((s) => s.toast);
  const settings = useApp((s) => s.settings) || {};
  const [bootErr, setBootErr] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [localSeq, setLocalSeq] = useState(() => getLocalOpenSeq());

  useEffect(() => {
    boot().catch((err) => setBootErr(String(err?.message || err)));
  }, [boot]);

  useEffect(() => subscribeLocalOpen((_video, _all, seq) => setLocalSeq(seq)), []);

  // 桌面端外部视频：双击 /「打开方式」/ 第二实例转发 + 拖拽视频文件进窗口
  useEffect(() => {
    const ex = typeof window !== 'undefined' ? window.api?.external : null;
    if (!ex) return undefined;
    let alive = true;
    const handleExternal = (list) => {
      if (!alive) return;
      if (Array.isArray(list) && list.length) openLocalVideos(list, toast);
    };
    // 先挂监听再取队列，避免取队列与主进程推送之间漏事件
    const offOpen = ex.onOpen ? ex.onOpen(handleExternal) : () => {};
    const drain = () => {
      if (!ex.take) return;
      ex.take()
        .then(handleExternal)
        .catch(() => {});
    };
    drain();
    // 窗口重新获得焦点时再兜底取一次：防止推送时渲染进程尚未就绪导致文件滞留在队列里
    window.addEventListener('focus', drain);
    document.addEventListener('visibilitychange', drain);

    let depth = 0;
    const hasFiles = (e) => {
      const dt = e?.dataTransfer;
      if (!dt) return false;
      try {
        return Array.from(dt.types || []).includes('Files');
      } catch {
        return false;
      }
    };
    const onEnter = (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth += 1;
      setDragOver(true);
    };
    const onOver = (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      try {
        e.dataTransfer.dropEffect = 'copy';
      } catch {
        /* ignore */
      }
    };
    const onLeave = (e) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragOver(false);
    };
    const onDrop = async (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragOver(false);
      const files = Array.from(e.dataTransfer?.files || []);
      const paths = files.map((f) => ex.pathForFile?.(f) || f.path || '').filter(Boolean);
      if (!paths.length) {
        toast('没有读到拖入的文件路径', 'error');
        return;
      }
      try {
        const list = await ex.describe(paths);
        if (!alive) return;
        if (!openLocalVideos(list, toast)) toast('拖入的文件不是可播放的视频文件', 'error');
      } catch (err) {
        toast('无法打开拖入的视频：' + (err?.message || err), 'error');
      }
    };
    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragover', onOver);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      alive = false;
      offOpen?.();
      window.removeEventListener('focus', drain);
      document.removeEventListener('visibilitychange', drain);
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [toast]);

  // apply UI prefs to <html> so CSS can key off them
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.density = settings.density === 'compact' ? 'compact' : 'comfortable';
    root.dataset.reduceMotion = settings.reduceMotion ? 'true' : 'false';
    root.dataset.mascot = settings.mascotOn === false ? 'off' : 'on';
  }, [settings.density, settings.reduceMotion, settings.mascotOn]);

  if (!ready) return <BootScreen error={bootErr} />;

  const dropVeil = dragOver ? (
    <div className="drop-veil" aria-hidden="true">
      <div className="drop-veil-card">
        <Icon name="folder" size={30} />
        <strong>松手，用菲林放映室播放</strong>
        <span>支持 MP4 / MOV / WebM 等常见视频文件</span>
      </div>
    </div>
  ) : null;

  const first = route.segments[0] || '';
  let page;
  if (first === 'watch' || first === 'offline' || first === 'local') {
    // player owns the entire window: no shell, no titlebar
    return (
      <>
        <ErrorBoundary>
          <Player key={first === 'local' ? `local-${localSeq}` : 'watch'} />
          <WindowResizeHandles />
        </ErrorBoundary>
        {dropVeil}
      </>
    );
  }
  if (first === 'search') page = <Search />;
  else if (first === 'browse') page = <Browse />;
  else if (first === 'detail') page = <Detail />;
  else if (first === 'live') page = <Live />;
  else if (first === 'library') page = <Library />;
  else if (first === 'settings') page = <Settings />;
  else page = <Home />;

  return (
    <ErrorBoundary>
      <Shell route={route}>
        <ErrorBoundary key={route.path}>{page}</ErrorBoundary>
      </Shell>
      <WindowResizeHandles />
      {dropVeil}
    </ErrorBoundary>
  );
}

createRoot(document.getElementById('root')).render(<App />);