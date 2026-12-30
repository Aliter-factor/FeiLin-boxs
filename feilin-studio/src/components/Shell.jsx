import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, errorText } from '../api';
import { Icon, Logo } from '../icons';
import { useApp } from '../store';
import { navStackSize, navigate, registerBackHandler, smartBack, useRoute } from '../router';
import { cls } from '../format';
import { FeilinDock } from './Feilin';
import {
  checkUpdate,
  formatBytes,
  getSkippedVersion,
  isAutoUpdateCheck,
  isNativeApp,
  skipVersion,
} from '../updater';
import { getUpdateDownloadState, startUpdateDownload, useUpdateDownload } from '../updateDownload';
import { pickAndOpenLocalVideos } from '../externalOpen';

const NAV = [
  { group: '发现', items: [
    { path: '/', label: '首页', sub: '放映厅', icon: 'home' },
    { path: '/search', label: '搜索', sub: '聚合搜索', icon: 'search' },
    { path: '/browse', label: '分类片库', sub: '按类型筛选', icon: 'compass' },
    { path: '/live', label: '电视直播', sub: '频道与线路', icon: 'tv' },
  ] },
  { group: '我的', items: [
    { path: '/library', label: '片库', sub: '收藏与历史', icon: 'bookmark' },
    { path: '/settings', label: '设置', sub: '源、解析与外观', icon: 'settings' },
  ] },
];

const MOBILE_PAGES = {
  '': { title: '菲林放映室', sub: 'FEILIN PICTURE HOUSE', root: true },
  search: { title: '聚合搜索', sub: '一次输入，全网找片', root: true },
  browse: { title: '分类片库', sub: '按类型、年份、地区找片', root: true },
  live: { title: '电视直播', sub: '频道与线路', root: true },
  library: { title: '我的片库', sub: '收藏与观看记录', root: true },
  settings: { title: '设置', sub: '片源、解析与外观', root: false },
  detail: { title: '影片详情', sub: '', root: false },
};

export function WindowControls({ light = false }) {
  const [maxed, setMaxed] = useState(false);
  useEffect(() => {
    let alive = true;
    api.win?.isMaximized?.().then((v) => alive && setMaxed(Boolean(v))).catch(() => {});
    const off = api.win?.onMaximizeChange?.((v) => setMaxed(Boolean(v)));
    return () => {
      alive = false;
      off?.();
    };
  }, []);
  return (
    <div className={cls('win-controls', light && 'is-light')}>
      <button type="button" className="win-btn" aria-label="最小化" onClick={() => api.win?.minimize?.()}>
        <Icon name="minimize" size={15} stroke={1.6} />
      </button>
      <button type="button" className="win-btn" aria-label={maxed ? '还原' : '最大化'} onClick={() => api.win?.toggleMaximize?.()}>
        <Icon name={maxed ? 'restore' : 'maximize'} size={14} stroke={1.6} />
      </button>
      <button type="button" className="win-btn win-close" aria-label="关闭" onClick={() => api.win?.close?.()}>
        <Icon name="close" size={15} stroke={1.6} />
      </button>
    </div>
  );
}

function UpdateBanner() {
  const info = useApp((s) => s.info);
  const toast = useApp((s) => s.toast);
  const [upd, setUpd] = useState(null);
  const dl = useUpdateDownload();
  const doneToastRef = useRef('');
  const errToastRef = useRef('');

  useEffect(() => {
    if (!info?.version || !isAutoUpdateCheck()) return;
    let alive = true;
    let timer = 0;
    let running = false;
    let attempts = 0;
    let lastOkAt = 0;

    const run = async (force) => {
      if (!alive || running) return;
      running = true;
      attempts += 1;
      try {
        const res = await checkUpdate(info.version, { force });
        if (!alive) return;
        if (res && res.ok) {
          lastOkAt = Date.now();
          attempts = 0;
          if (res.hasUpdate && getSkippedVersion() !== res.latestVersion) {
            setUpd(res);
            return;
          }
          if (!res.hasUpdate) setUpd(null);
          return;
        }
      } catch {
        /* ignore */
      } finally {
        running = false;
      }
      if (alive && attempts < 4) {
        clearTimeout(timer);
        timer = setTimeout(() => void run(true), 6000 * attempts);
      }
    };

    // 启动后快速检查一次；失败自动重试，网络恢复或回到前台时补查，避免一次断网就整天不提示
    timer = setTimeout(() => void run(true), isNativeApp() ? 1600 : 1200);
    const onOnline = () => {
      attempts = 0;
      void run(true);
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastOkAt > 10 * 60 * 1000) {
        attempts = 0;
        void run(true);
      }
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      clearTimeout(timer);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [info?.version]);

  useEffect(() => {
    if (!upd) return;
    const sameVer = dl.version === upd.latestVersion;
    if (dl.state === 'done' && sameVer && doneToastRef.current !== upd.latestVersion) {
      doneToastRef.current = upd.latestVersion;
      toast('下载完成，正在调起安装界面', 'success');
      const t = setTimeout(() => setUpd(null), 1800);
      return () => clearTimeout(t);
    }
    if (dl.state === 'failed' && sameVer) {
      const key = upd.latestVersion + '|' + (dl.error || '');
      if (errToastRef.current !== key) {
        errToastRef.current = key;
        toast(dl.error || '下载失败，请稍后重试', 'error');
      }
    }
  }, [dl.state, dl.version, dl.error, upd, toast]);

  if (!upd) return null;

  const sameVer = !dl.version || dl.version === upd.latestVersion;
  const dlActive = sameVer && ['pending', 'downloading', 'paused'].includes(dl.state);
  const dlDone = sameVer && dl.state === 'done';
  const dlFailed = sameVer && dl.state === 'failed';
  const pct = Math.round((dl.progress || 0) * 100);

  const install = async () => {
    if (!isNativeApp()) {
      const url = upd.htmlUrl || upd.apkUrl || 'https://github.com/Aliter-factor/FeiLin-boxs/releases';
      try {
        if (window.api?.openExternal) await window.api.openExternal(url);
        else window.open(url, '_blank');
      } catch {
        /* ignore */
      }
      return;
    }
    if (!upd.apkUrl) {
      toast(upd.htmlUrl ? '该版本暂未提供 APK，正在打开发布页' : '该版本暂未提供安装包，请稍后再试', 'info');
      if (upd.htmlUrl) {
        try {
          await window.api?.openExternal?.(upd.htmlUrl);
        } catch {
          /* ignore */
        }
      }
      return;
    }
    try {
      const before = getUpdateDownloadState();
      const reused = before.state !== 'idle' && before.version === upd.latestVersion && before.state !== 'failed';
      await startUpdateDownload(upd);
      if (!reused) toast('开始下载安装包，可在通知栏查看进度', 'success');
    } catch (e) {
      toast((e && e.message) || '启动更新失败', 'error');
    }
  };

  const subText = (() => {
    if (dlActive) {
      return `正在下载 ${pct}%${dl.total > 0 ? ` · ${formatBytes(dl.bytes || 0)} / ${formatBytes(dl.total)}` : ''}`;
    }
    if (dlDone) return '下载完成，正在调起安装…';
    if (dlFailed) return dl.error || '下载失败';
    if (upd.notes) return String(upd.notes).split('\n').filter(Boolean)[0].slice(0, 42);
    return upd.size ? `安装包 ${formatBytes(upd.size)}` : '点击立即获取新版本';
  })();

  return (
    <div className="update-banner" role="status">
      <span className="ub-icon">
        <Icon name="download" size={17} />
      </span>
      <div className="ub-copy">
        <strong>发现新版本 v{upd.latestVersion}</strong>
        <span>{subText}</span>
      </div>
      <button type="button" className="btn btn-primary btn-xs ub-go" onClick={install} disabled={dlActive}>
        {dlActive ? `下载中 ${pct}%` : dlDone ? '重新安装' : dlFailed ? '重试更新' : isNativeApp() ? (upd.apkUrl ? '立即更新' : '查看发布页') : '前往下载'}
      </button>
      <button
        type="button"
        className="ub-x"
        aria-label="忽略此版本"
        title="忽略此版本"
        onClick={() => {
          skipVersion(upd.latestVersion);
          setUpd(null);
        }}
      >
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}

function Toasts() {
  const toasts = useApp((s) => s.toasts);
  const dismiss = useApp((s) => s.dismissToast);
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={cls('toast', `tone-${t.tone}`)}>
          <span className="toast-mark">
            <Icon name={t.tone === 'error' ? 'alert' : t.tone === 'success' ? 'check' : 'info'} size={15} />
          </span>
          <span className="toast-text">{t.message}</span>
          <button type="button" className="toast-x" aria-label="关闭提示" onClick={() => dismiss(t.id)}>
            <Icon name="x" size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}

function CommandPalette() {
  const open = useApp((s) => s.paletteOpen);
  const setOpen = useApp((s) => s.setPaletteOpen);
  const homeCache = useApp((s) => s.homeCache);
  const toast = useApp((s) => s.toast);
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);
  const inputRef = useRef(null);

  useEffect(() => {
    if (open) {
      setQ('');
      setIdx(0);
      setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [open]);

  // 返回键 / Esc 先关面板
  useEffect(() => {
    if (!open) return undefined;
    return registerBackHandler(() => {
      setOpen(false);
      return true;
    });
  }, [open, setOpen]);

  const titles = useMemo(() => {
    const out = [];
    const seen = new Set();
    for (const sec of homeCache?.sections || []) {
      for (const item of sec.items || []) {
        const k = item.siteKey + '::' + item.vod_id;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(item);
      }
    }
    return out;
  }, [homeCache]);

  const items = useMemo(() => {
    const kw = q.trim().toLowerCase();
    const list = [];
    if (typeof window !== 'undefined' && window.api?.external) {
      const sub = '选择本机视频文件，用内置播放器放映';
      if (!kw || '打开本地视频'.includes(kw) || 'local video'.includes(kw) || sub.includes(kw)) {
        list.push({
          kind: 'action',
          key: '__open-local',
          label: '打开本地视频…',
          sub,
          icon: 'folder',
          run: () => void pickAndOpenLocalVideos(toast),
        });
      }
    }
    for (const g of NAV) {
      for (const n of g.items) {
        if (!kw || n.label.toLowerCase().includes(kw) || n.sub.includes(kw) || g.group.includes(kw)) {
          list.push({ kind: 'nav', key: n.path, label: n.label, sub: n.sub, icon: n.icon, run: () => navigate(n.path) });
        }
      }
    }
    if (kw) {
      list.push({
        kind: 'search',
        key: '__search',
        label: `搜索 “${q.trim()}”`,
        sub: '在全部已启用的影视源里聚合搜索',
        icon: 'search',
        run: () => navigate(`/search?q=${encodeURIComponent(q.trim())}`),
      });
      const hits = titles
        .filter((t) => String(t.vod_name || '').toLowerCase().includes(kw))
        .slice(0, 8)
        .map((t) => ({
          kind: 'vod',
          key: `${t.siteKey}::${t.vod_id}`,
          label: t.vod_name,
          sub: [t.vod_year, t.type_name, t.siteName].filter(Boolean).join(' · '),
          icon: 'film',
          picture: t.vod_pic,
          run: () => navigate(`/detail/${encodeURIComponent(t.siteKey)}/${encodeURIComponent(String(t.vod_id))}`),
        }));
      list.push(...hits);
    }
    return list.slice(0, 12);
  }, [q, titles]);

  useEffect(() => {
    setIdx(0);
  }, [q]);

  if (!open) return null;

  const run = (it) => {
    setOpen(false);
    it?.run?.();
  };

  return (
    <div className="palette-veil" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
      <div className="palette" role="dialog" aria-label="快速命令面板">
        <div className="palette-input">
          <Icon name="search" size={18} />
          <input
            ref={inputRef}
            value={q}
            placeholder="搜索片名，或跳转到页面…"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setIdx((i) => (i + 1) % Math.max(1, items.length));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setIdx((i) => (i - 1 + Math.max(1, items.length)) % Math.max(1, items.length));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                run(items[idx]);
              } else if (e.key === 'Escape') {
                setOpen(false);
              }
            }}
          />
          <kbd>Esc</kbd>
        </div>
        <div className="palette-list">
          {items.length === 0 && <div className="palette-empty">没有匹配的命令，直接回车可去搜索页。</div>}
          {items.map((it, i) => (
            <button
              key={it.key}
              type="button"
              className={cls('palette-item', i === idx && 'is-active')}
              onMouseEnter={() => setIdx(i)}
              onClick={() => run(it)}
            >
              <span className="palette-ico">
                {it.picture ? <img src={it.picture} alt="" /> : <Icon name={it.icon} size={16} />}
              </span>
              <span className="palette-label">{it.label}</span>
              <span className="palette-sub">{it.sub}</span>
              {i === idx && <span className="palette-enter">↵</span>}
            </button>
          ))}
        </div>
        <div className="palette-foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
          <span><kbd>Enter</kbd> 打开</span>
          <span><kbd>Ctrl</kbd>+<kbd>K</kbd> 随时呼出</span>
        </div>
      </div>
    </div>
  );
}

export function Shell({ route, children }) {
  const settings = useApp((s) => s.settings) || {};
  const isMobile = typeof document !== 'undefined' && document.documentElement.dataset.mobile === 'true';
  const collapsed = !isMobile && Boolean(settings.sidebarCollapsed);
  const toggleSidebar = useApp((s) => s.toggleSidebar);
  const setPaletteOpen = useApp((s) => s.setPaletteOpen);
  const toast = useApp((s) => s.toast);
  const info = useApp((s) => s.info);
  const libraryVersion = useApp((s) => s.libraryVersion);
  const [syncing, setSyncing] = useState(false);
  const [counts, setCounts] = useState({ fav: 0, history: 0 });
  const [, setNavRev] = useState(0);
  const [chromeHidden, setChromeHidden] = useState(false);
  const [tabCompact, setTabCompact] = useState(false);
  const mainRef = useRef(null);
  const lastScrollRef = useRef(0);
  const lastExitRef = useRef(0);
  const rootSegRef = useRef('');
  rootSegRef.current = route.segments[0] || '';

  useEffect(() => {
    const bump = () => setNavRev((v) => v + 1);
    window.addEventListener('feilin:navstack', bump);
    return () => window.removeEventListener('feilin:navstack', bump);
  }, []);

  useEffect(() => {
    let alive = true;
    api.library
      .get()
      .then((lib) => {
        if (alive) setCounts({ fav: lib.favorites?.length || 0, history: lib.history?.length || 0 });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [libraryVersion]);

  // reset scroll + chrome on route change
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
    lastScrollRef.current = 0;
    setChromeHidden(false);
    setTabCompact(false);
  }, [route.path]);

  // ---- 手机端滚动联动：下滑时顶部栏收起、底部 tabbar 缩略；上滑或回到顶部恢复 ----
  useEffect(() => {
    if (!isMobile) return undefined;
    const el = mainRef.current;
    if (!el) return undefined;
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const y = el.scrollTop;
        if (y <= 18) {
          lastScrollRef.current = 0;
          setTabCompact(false);
          setChromeHidden(false);
          return;
        }
        const dy = y - lastScrollRef.current;
        if (Math.abs(dy) < 5) return;
        lastScrollRef.current = y;
        const down = dy > 0;
        setTabCompact(down);
        // 搜索页 / 设置页顶部有吸顶条，顶栏不收起；其余页面下滑时顶栏收起、底栏缩略
        const seg = rootSegRef.current;
        setChromeHidden(down && y > 110 && seg !== 'search' && seg !== 'settings');
      });
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [isMobile]);

  // ---- 统一返回逻辑：手机返回键 / 标题栏后退 / 详情返回 ----
  const handleBack = useCallback(() => {
    const r = smartBack();
    if (r === 'exit') {
      if (!isMobile) return 'handled';
      const now = Date.now();
      if (now - lastExitRef.current < 2000) {
        lastExitRef.current = 0;
        return 'exit';
      }
      lastExitRef.current = now;
      toast('再按一次返回键退出菲林放映室', 'info', 2000);
      return 'handled';
    }
    return 'handled';
  }, [isMobile, toast]);

  useEffect(() => {
    window.__FEILIN_BACK__ = handleBack;
    return () => {
      if (window.__FEILIN_BACK__ === handleBack) {
        try {
          delete window.__FEILIN_BACK__;
        } catch {
          window.__FEILIN_BACK__ = undefined;
        }
      }
    };
  }, [handleBack]);

  const onKey = useCallback(
    (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen(true);
      } else if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '')) {
        e.preventDefault();
        navigate('/search');
        setTimeout(() => window.dispatchEvent(new CustomEvent('focus-search-input')), 80);
      }
    },
    [setPaletteOpen]
  );
  useEffect(() => {
    if (isMobile) return undefined;
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onKey, isMobile]);

  const syncAll = async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      const res = await api.sources.syncAll();
      const ok = (res || []).filter((r) => r && r.ok !== false).length;
      toast(`配置同步完成（${ok || (res || []).length} 个源已刷新）`, 'success');
    } catch (err) {
      toast('同步失败：' + errorText(err), 'error');
    } finally {
      setSyncing(false);
    }
  };

  const activePath = route.path;
  const isActive = (p) => (p === '/' ? activePath === '/' : activePath.startsWith(p));
  const rootSeg = route.segments[0] || '';
  const pageMeta = MOBILE_PAGES[rootSeg] || { title: '菲林放映室', sub: '', root: false };
  const immersive = isMobile && rootSeg === 'detail';
  const canBack = navStackSize() > 0 || route.path !== '/';

  const mobileTabs = [
    { path: '/', label: '首页', icon: 'home' },
    { path: '/search', label: '搜索', icon: 'search' },
    { path: '/browse', label: '分类', icon: 'compass' },
    { path: '/live', label: '直播', icon: 'tv' },
    { path: '/library', label: '片库', icon: 'bookmark' },
  ];

  return (
    <div className={cls('app', collapsed && 'is-collapsed', isMobile && 'is-mobile', immersive && 'is-immersive')}>
      {!isMobile && (
        <aside className="sidebar">
          <div className="side-brand" onDoubleClick={() => navigate('/')}>
            <span className="brand-mark">
              <Logo size={36} />
            </span>
            {!collapsed && (
              <span className="brand-text">
                <strong>菲林放映室</strong>
                <em>FEILIN PICTURE HOUSE</em>
              </span>
            )}
          </div>

          <nav className="side-nav" aria-label="主导航">
            {NAV.map((g) => (
              <div className="nav-group" key={g.group}>
                {!collapsed && <div className="nav-group-title">{g.group}</div>}
                {g.items.map((n) => (
                  <button
                    key={n.path}
                    type="button"
                    className={cls('nav-item', isActive(n.path) && 'is-active')}
                    onClick={() => navigate(n.path)}
                    title={collapsed ? `${n.label} · ${n.sub}` : undefined}
                  >
                    <span className="nav-ico">
                      <Icon name={n.icon} size={19} />
                    </span>
                    {!collapsed && (
                      <span className="nav-copy">
                        <strong>{n.label}</strong>
                        <em>{n.sub}</em>
                      </span>
                    )}
                    {!collapsed && n.path === '/library' && counts.fav + counts.history > 0 && (
                      <span className="nav-count">{counts.fav + counts.history}</span>
                    )}
                  </button>
                ))}
              </div>
            ))}
          </nav>

          <div className="side-spacer" />

          <FeilinDock collapsed={collapsed} enabled={settings.mascotOn !== false} defaultAnim={settings.mascotSet || 'auto'} />

          <div className="side-foot">
            {window.api?.external && (
              <button
                type="button"
                className="side-sync side-open-local"
                onClick={() => void pickAndOpenLocalVideos(toast)}
                title="打开本地视频"
              >
                <Icon name="folder" size={15} />
                {!collapsed && <span>打开本地视频</span>}
              </button>
            )}
            <button type="button" className="side-sync" onClick={syncAll} disabled={syncing} title="同步全部配置源">
              <Icon name="refresh" size={15} className={syncing ? 'spin' : ''} />
              {!collapsed && <span>{syncing ? '同步中…' : '同步配置'}</span>}
            </button>
            {!collapsed && <span className="side-ver">v{info?.version || '0.1.0'} · 菲林版</span>}
          </div>
        </aside>
      )}

      <div className="main">
        {!isMobile && (
          <header className="titlebar" onDoubleClick={(e) => {
            if (e.target === e.currentTarget) api.win?.toggleMaximize?.();
          }}>
            <div className="tb-left">
              <button type="button" className="tb-btn tb-collapse-btn no-drag" aria-label="收起或展开侧栏" onClick={toggleSidebar}>
                <Icon name={collapsed ? 'chevronRight' : 'chevronLeft'} size={17} />
              </button>
              <button type="button" className="tb-btn tb-back-btn no-drag" aria-label="后退" disabled={!canBack} onClick={handleBack}>
                <Icon name="arrowLeft" size={17} />
              </button>
              <div className="tb-drag" />
            </div>
            <button type="button" className="tb-search no-drag" onClick={() => setPaletteOpen(true)}>
              <Icon name="search" size={15} />
              <span>搜索影片、剧集、动漫，或跳转页面…</span>
              <kbd>Ctrl K</kbd>
            </button>
            <div className="tb-right no-drag">
              <WindowControls />
            </div>
          </header>
        )}

        {isMobile && (
          <header className={cls('mob-topbar', chromeHidden && 'is-hidden', rootSeg === '' && 'is-home')}>
            <div className="mtb-left">
              {!pageMeta.root ? (
                <button type="button" className="mtb-btn mtb-back" aria-label="返回" onClick={handleBack}>
                  <Icon name="arrowLeft" size={21} />
                </button>
              ) : rootSeg === '' ? (
                <span className="mtb-logo">
                  <Logo size={30} />
                </span>
              ) : null}
              <div className="mtb-title">
                <strong>{pageMeta.title}</strong>
                {pageMeta.sub && <em>{pageMeta.sub}</em>}
              </div>
            </div>
            <div className="mtb-right">
              {rootSeg !== 'search' && (
                <button type="button" className="mtb-btn" aria-label="搜索" onClick={() => navigate('/search')}>
                  <Icon name="search" size={19} />
                </button>
              )}
              {rootSeg !== 'settings' && (
                <button type="button" className="mtb-btn" aria-label="设置" onClick={() => navigate('/settings')}>
                  <Icon name="settings" size={19} />
                </button>
              )}
            </div>
          </header>
        )}

        <main className="content" ref={mainRef}>
          {children}
        </main>
      </div>

      {isMobile && !immersive && (
        <nav className={cls('mob-tabbar', tabCompact && 'is-compact')} aria-label="底栏导航">
          {mobileTabs.map((t) => (
            <button
              key={t.path}
              type="button"
              className={cls('mob-tab', isActive(t.path) && 'is-active')}
              onClick={() => {
                if (isActive(t.path) && activePath !== t.path) {
                  navigate(t.path, { back: true });
                } else {
                  navigate(t.path);
                }
              }}
            >
              <Icon name={t.icon} size={20} />
              <span>{t.label}</span>
            </button>
          ))}
        </nav>
      )}

      <UpdateBanner />
      <Toasts />
      <CommandPalette />
    </div>
  );
}