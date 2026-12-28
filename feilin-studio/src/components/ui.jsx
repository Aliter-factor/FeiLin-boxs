import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../icons';
import { cls, scoreOf, yearOf } from '../format';
import { navigate } from '../router';
import { IS_LOW_TIER } from '../deviceProfile';

const FALLBACK_TONES = [
  ['#3b2233', '#7a3b3b', '#FFB224'],
  ['#1f2f3d', '#2f5b6b', '#FFD36A'],
  ['#2c2140', '#5b3b7a', '#FF8A6B'],
  ['#33281e', '#6b4a2a', '#FFC24B'],
  ['#1d3230', '#2f6b62', '#F8E9CF'],
];

function toneFor(title) {
  let h = 0;
  for (const ch of String(title || 'x')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return FALLBACK_TONES[h % FALLBACK_TONES.length];
}

export function Poster({ vod, className = '', size = 'card', eager = false }) {
  const allowEager = eager && !IS_LOW_TIER;
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(allowEager);
  const [loaded, setLoaded] = useState(false);
  const holderRef = useRef(null);
  const imgRef = useRef(null);
  const src = vod?.vod_pic || vod?.pic || '';
  useEffect(() => {
    setFailed(false);
    setLoaded(false);
    setReady(allowEager);
  }, [src, allowEager]);

  // 先让文字 / 卡片排版完成，再把图片放进加载队列（进入视口附近且浏览器空闲时）
  useEffect(() => {
    if (ready || !src || failed) return undefined;
    const el = holderRef.current;
    if (!el) return undefined;
    let cancelled = false;
    const trigger = () => {
      if (cancelled) return;
      const run = () => {
        if (!cancelled) setReady(true);
      };
      if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(run, { timeout: IS_LOW_TIER ? 60 : 200 });
      } else {
        setTimeout(run, 16);
      }
    };
    if (typeof IntersectionObserver === 'undefined') {
      trigger();
      return () => {
        cancelled = true;
      };
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          io.disconnect();
          trigger();
        }
      },
      { rootMargin: IS_LOW_TIER ? '140px 0px' : '320px 0px' }
    );
    io.observe(el);
    return () => {
      cancelled = true;
      io.disconnect();
    };
  }, [ready, src, failed]);

  const tone = toneFor(vod?.vod_name || vod?.name);
  const title = vod?.vod_name || vod?.name || '未命名';
  if (!src || failed) {
    return (
      <div
        className={cls('poster poster-fallback', className)}
        style={{ background: `linear-gradient(150deg, ${tone[0]}, ${tone[1]})` }}
        aria-label={title}
      >
        <div className="poster-fallback-reel" style={{ color: tone[2] }}>
          <Icon name="reel" size={size === 'mini' ? 26 : 44} stroke={1.4} />
        </div>
        {size !== 'mini' && <span className="poster-fallback-title">{title}</span>}
      </div>
    );
  }
  if (!ready) {
    return (
      <div
        ref={holderRef}
        className={cls('poster poster-ghost', className)}
        style={{ background: `linear-gradient(150deg, ${tone[0]}aa, ${tone[1]}88)` }}
        aria-label={title}
      >
        <div className="poster-fallback-reel" style={{ color: tone[2] }}>
          <Icon name="reel" size={size === 'mini' ? 20 : 32} stroke={1.2} />
        </div>
      </div>
    );
  }
  return (
    <img
      ref={imgRef}
      className={cls('poster', loaded && 'is-loaded', className)}
      src={src}
      alt={title}
      loading="lazy"
      decoding="async"
      fetchpriority={eager && !IS_LOW_TIER ? 'high' : 'low'}
      referrerPolicy="no-referrer"
      onLoad={() => setLoaded(true)}
      onError={() => setFailed(true)}
      draggable={false}
    />
  );
}

export function detailHref(vod) {
  if (!vod?.siteKey) return '/search';
  return `/detail/${encodeURIComponent(vod.siteKey)}/${encodeURIComponent(String(vod.vod_id ?? vod.vodId ?? ''))}`;
}

/** Standard 2:3 poster card used on home, search, browse and library. */
export function PosterCard({ vod, onClick, badge, sub, showPlay = true, compact = false, progress = null, eager = false }) {
  const title = vod.vod_name || vod.name || '未命名';
  const score = scoreOf(vod);
  const year = yearOf(vod);
  const remarks = vod.vod_remarks || '';
  const go = onClick || (() => navigate(detailHref(vod)));
  return (
    <article className={cls('pcard', compact && 'is-compact')}>
      <button type="button" className="pcard-hit" onClick={go} title={title}>
        <div className="pcard-poster">
          <Poster vod={vod} eager={eager} />
          <div className="pcard-shade" />
          {score > 0 && <span className="pcard-score">{score.toFixed(1)}</span>}
          {badge != null && badge !== '' && <span className="pcard-badge">{badge}</span>}
          {remarks && <span className="pcard-remarks">{remarks}</span>}
          {showPlay && (
            <span className="pcard-play">
              <Icon name="play" size={20} />
            </span>
          )}
          {progress != null && (
            <span className="pcard-progress">
              <i style={{ width: `${Math.max(0, Math.min(100, progress * 100))}%` }} />
            </span>
          )}
        </div>
      </button>
      <div className="pcard-meta">
        <button type="button" className="pcard-title" onClick={go} title={title}>
          {title}
        </button>
        <div className="pcard-sub">
          {sub != null ? (
            sub
          ) : (
            <>
              {year > 0 && <span>{year}</span>}
              {vod.type_name && <span>{vod.type_name}</span>}
              {vod.siteName && <span className="pcard-source">{vod.siteName}</span>}
            </>
          )}
        </div>
      </div>
    </article>
  );
}

export function SkeletonCard() {
  return (
    <div className="pcard is-skeleton" aria-hidden="true">
      <div className="pcard-poster sk" />
      <div className="pcard-meta">
        <div className="sk sk-line" style={{ width: '76%' }} />
        <div className="sk sk-line" style={{ width: '46%', height: 10 }} />
      </div>
    </div>
  );
}

export function SkeletonGrid({ count = 12 }) {
  return (
    <div className="poster-grid">
      {Array.from({ length: count }, (_, i) => (
        <SkeletonCard key={i} />
      ))}
    </div>
  );
}

export function Spinner({ size = 18, className = '' }) {
  return <Icon name="loader" size={size} className={cls('spin', className)} />;
}

export function EmptyState({ title, text, art = 'hero', actions, small = false }) {
  return (
    <div className={cls('empty', small && 'is-small')}>
      {art && (
        <div className="empty-art">
          {art === 'scene' ? (
            <img src="./assets/img/feilin-scene.jpg" alt="" draggable={false} />
          ) : (
            <img src="./assets/img/feilin-hero.png" alt="菲林" draggable={false} />
          )}
        </div>
      )}
      <div className="empty-copy">
        <h3>{title}</h3>
        {text && <p>{text}</p>}
        {actions && <div className="empty-actions">{actions}</div>}
      </div>
    </div>
  );
}

export function ErrorState({ title = '这里卡带了', message, onRetry, retryText = '再试一次' }) {
  return (
    <div className="error-state" role="alert">
      <div className="error-icon">
        <Icon name="alert" size={20} />
      </div>
      <div>
        <strong>{title}</strong>
        {message && <p>{message}</p>}
      </div>
      {onRetry && (
        <button type="button" className="btn btn-soft" onClick={onRetry}>
          <Icon name="refresh" size={15} /> {retryText}
        </button>
      )}
    </div>
  );
}

export function Toggle({ checked, onChange, label, disabled }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={cls('toggle', checked && 'is-on')}
      onClick={() => onChange?.(!checked)}
    >
      <i />
    </button>
  );
}

export function Segmented({ options, value, onChange, size = 'md', ariaLabel }) {
  return (
    <div className={cls('segmented', size === 'sm' && 'is-sm')} role="tablist" aria-label={ariaLabel}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="tab"
          aria-selected={value === o.value}
          className={cls('segmented-item', value === o.value && 'is-active')}
          onClick={() => onChange?.(o.value)}
          title={o.title}
        >
          {o.icon && <Icon name={o.icon} size={size === 'sm' ? 14 : 15} />}
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Click once to arm, click again within 3s to confirm destructive actions. */
export function ConfirmButton({ children, confirmText = '再点一次确认', onConfirm, className = 'btn btn-danger-ghost', disabled }) {
  const [armed, setArmed] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <button
      type="button"
      className={cls(className, armed && 'is-armed')}
      disabled={disabled}
      onClick={() => {
        if (armed) {
          clearTimeout(timer.current);
          setArmed(false);
          onConfirm?.();
        } else {
          setArmed(true);
          timer.current = setTimeout(() => setArmed(false), 3000);
        }
      }}
    >
      {armed ? confirmText : children}
    </button>
  );
}

export function Field({ label, hint, children }) {
  return (
    <label className="field">
      {label && <span className="field-label">{label}</span>}
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

/** Highlighted text for search hits */
export function Hi({ text, query }) {
  const parts = useMemo(() => {
    const src = String(text || '');
    const q = String(query || '').trim();
    if (!q) return [{ text: src, hit: false }];
    const tokens = q.split(/\s+/).filter(Boolean).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (!tokens.length) return [{ text: src, hit: false }];
    const re = new RegExp(`(${tokens.join('|')})`, 'ig');
    const out = [];
    let last = 0;
    let m;
    while ((m = re.exec(src))) {
      if (m.index > last) out.push({ text: src.slice(last, m.index), hit: false });
      out.push({ text: m[0], hit: true });
      last = m.index + m[0].length;
      if (!m[0].length) re.lastIndex++;
    }
    if (last < src.length) out.push({ text: src.slice(last), hit: false });
    return out;
  }, [text, query]);
  return (
    <>
      {parts.map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : <React.Fragment key={i}>{p.text}</React.Fragment>))}
    </>
  );
}

/** 自定义下拉选择：替代原生 select，保证手机 WebView 里弹层也有完整胶片风样式 */
export function SelectMenu({ value, onChange, options, ariaLabel, className }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);
  const current = options.find((o) => o.value === value) || options[0];
  return (
    <div className={cls('filter-dd', open && 'is-open', className)} ref={ref}>
      <button
        type="button"
        className="filter-dd-btn"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span>{current ? current.label : ''}</span>
        <Icon name="chevronDown" size={14} />
      </button>
      {open && (
        <div className="filter-dd-menu" role="listbox" aria-label={ariaLabel}>
          {options.map((o) => (
            <button
              key={o.value}
              type="button"
              role="option"
              aria-selected={o.value === value}
              className={cls('filter-dd-item', o.value === value && 'is-active')}
              onClick={() => {
                onChange(o.value);
                setOpen(false);
              }}
            >
              <span>{o.label}</span>
              {o.value === value && <Icon name="check" size={13} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function useOutside(ref, handler, active = true) {
  useEffect(() => {
    if (!active) return;
    const onDown = (e) => {
      if (ref.current && !ref.current.contains(e.target)) handler(e);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [ref, handler, active]);
}