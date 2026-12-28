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
  return route.segments[0] === 'watch' || route.segments[0] === 'offline';
}

function App() {
  const route = useRoute();
  const ready = useApp((s) => s.ready);
  const boot = useApp((s) => s.boot);
  const settings = useApp((s) => s.settings) || {};
  const [bootErr, setBootErr] = useState('');

  useEffect(() => {
    boot().catch((err) => setBootErr(String(err?.message || err)));
  }, [boot]);

  // apply UI prefs to <html> so CSS can key off them
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.density = settings.density === 'compact' ? 'compact' : 'comfortable';
    root.dataset.reduceMotion = settings.reduceMotion ? 'true' : 'false';
    root.dataset.mascot = settings.mascotOn === false ? 'off' : 'on';
  }, [settings.density, settings.reduceMotion, settings.mascotOn]);

  if (!ready) return <BootScreen error={bootErr} />;

  const first = route.segments[0] || '';
  let page;
  if (first === 'watch' || first === 'offline') {
    // player owns the entire window: no shell, no titlebar
    return (
      <ErrorBoundary>
        <Player />
        <WindowResizeHandles />
      </ErrorBoundary>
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
    </ErrorBoundary>
  );
}

createRoot(document.getElementById('root')).render(<App />);