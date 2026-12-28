import React, { useEffect, useRef, useState } from 'react';
import { FeilinRig, FEILIN_LINES } from '../mascot/rig';
import { IS_LOW_TIER, IS_MID_TIER } from '../deviceProfile';

/**
 * Canvas wrapper for the Feilin rig. Pass `rigRef` to drive it directly (player),
 * or just props for mood / anim.
 *
 * 低配设备（内存 <= 2GB / 4 核以下 / 老 WebView）不启动逐帧 Canvas：
 * 直接展示静态立绘，避免 52 张 PNG 解码 + 60fps 重绘把 WebView 渲染进程压垮。
 */
export function FeilinCanvas(props) {
  if (IS_LOW_TIER) {
    const { height = 140, className = '', style } = props;
    return (
      <img
        src="./assets/img/feilin-hero.png"
        alt="原创角色菲林"
        draggable={false}
        decoding="async"
        className={'feilin-canvas feilin-canvas-static ' + className}
        style={{ height, width: 'auto', maxWidth: '100%', objectFit: 'contain', ...style }}
      />
    );
  }
  return <FeilinCanvasLive {...props} />;
}

function FeilinCanvasLive({
  height = 140,
  mood = 'idle',
  anim = 'auto',
  speed = 1,
  interactive = true,
  followPointer = true,
  rigRef,
  className = '',
  style,
  onRig,
}) {
  const canvasRef = useRef(null);
  const innerRef = useRef(null);
  const propsRef = useRef({ mood, anim, speed, interactive, followPointer });
  propsRef.current = { mood, anim, speed, interactive, followPointer };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const rig = new FeilinRig(canvas, {
      height,
      dprCap: IS_MID_TIER ? 1.5 : 2,
      fpsCap: IS_MID_TIER ? 30 : 0,
    });
    innerRef.current = rig;
    if (rigRef) rigRef.current = rig;
    onRig?.(rig);
    rig.setMood(propsRef.current.mood);
    rig.setAnim(propsRef.current.anim);
    rig.setSpeed(propsRef.current.speed);

    const resize = () => rig.resize();
    let ro = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(resize);
      ro.observe(canvas);
    } else {
      window.addEventListener('resize', resize);
    }

    const onMove = (e) => {
      if (!propsRef.current.interactive || !propsRef.current.followPointer) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rig.pos.y - height * 0.45;
      const nx = (e.clientX - cx) / 240;
      const ny = (e.clientY - cy) / 180;
      const near = e.clientX > rect.left - 420 && e.clientX < rect.right + 420 && e.clientY > rect.top - 260 && e.clientY < rect.bottom + 120;
      rig.setPointer(nx, ny, near);
    };
    window.addEventListener('mousemove', onMove, { passive: true });

    // 页面退到后台 / 组件滚出可视区时暂停 rAF，避免隐藏页面继续烧 CPU 和 GPU
    let inView = true;
    const syncRun = () => {
      const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
      if (!hidden && inView) rig.start();
      else rig.pause();
    };
    let io = null;
    if (typeof IntersectionObserver !== 'undefined') {
      io = new IntersectionObserver(
        (entries) => {
          inView = entries.some((en) => en.isIntersecting);
          syncRun();
        },
        { threshold: 0.01 }
      );
      io.observe(canvas);
    }
    document.addEventListener('visibilitychange', syncRun);
    // 系统内存吃紧时暂停动画，把 GPU/内存让给视频解码
    const onTrim = () => rig.pause();
    window.addEventListener('feilin:trim', onTrim);

    syncRun();
    return () => {
      io?.disconnect();
      if (ro) ro.disconnect();
      else window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', syncRun);
      window.removeEventListener('feilin:trim', onTrim);
      window.removeEventListener('mousemove', onMove);
      rig.destroy();
      if (rigRef) rigRef.current = null;
      innerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [height]);

  useEffect(() => {
    innerRef.current?.setMood(mood);
  }, [mood]);
  useEffect(() => {
    innerRef.current?.setAnim(anim);
  }, [anim]);
  useEffect(() => {
    innerRef.current?.setSpeed(speed);
  }, [speed]);

  const onClick = () => {
    if (!interactive || !innerRef.current) return;
    innerRef.current.react(Math.random() < 0.5 ? 'wave' : 'hop');
  };

  return (
    <canvas
      ref={canvasRef}
      className={'feilin-canvas ' + className}
      style={{ height, ...style }}
      onClick={onClick}
      aria-label="原创角色菲林"
      role="img"
    />
  );
}

/** Sidebar desk companion: idle / look cycles, clicks make it wave and talk. */
export function FeilinDock({ collapsed, enabled = true, defaultAnim = 'auto' }) {
  const rigRef = useRef(null);
  const [line, setLine] = useState('');
  const [show, setShow] = useState(false);
  const timerRef = useRef(0);
  const idxRef = useRef(Math.floor(Math.random() * FEILIN_LINES.length));

  useEffect(() => {
    if (!enabled || collapsed) {
      setShow(false);
      return;
    }
    const first = setTimeout(() => {
      if (Math.random() < 0.9) {
        idxRef.current = (idxRef.current + 1) % FEILIN_LINES.length;
        setLine(FEILIN_LINES[idxRef.current]);
        setShow(true);
        timerRef.current = setTimeout(() => setShow(false), 4200);
      }
    }, 2200);
    return () => {
      clearTimeout(first);
      clearTimeout(timerRef.current);
    };
  }, [enabled, collapsed]);

  if (!enabled) return null;

  const poke = () => {
    const rig = rigRef.current;
    if (rig) rig.react('wave', 1.5);
    idxRef.current = (idxRef.current + 1) % FEILIN_LINES.length;
    setLine(FEILIN_LINES[idxRef.current]);
    setShow(true);
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setShow(false), 3600);
  };

  return (
    <div className={'dock ' + (collapsed ? 'is-collapsed' : '')}>
      {!collapsed && (
        <div className={'dock-bubble ' + (show ? 'is-show' : '')} aria-live="polite">
          <span>{line}</span>
        </div>
      )}
      <button type="button" className="dock-stage" onClick={poke} title="戳一下菲林" aria-label="和菲林互动">
        <FeilinCanvas
          height={collapsed ? 60 : 114}
          mood="idle"
          anim={defaultAnim === 'auto' ? 'look' : defaultAnim}
          rigRef={rigRef}
          interactive={false}
          followPointer={false}
        />
        {!collapsed && <span className="dock-name">菲林 · 放映员</span>}
      </button>
    </div>
  );
}