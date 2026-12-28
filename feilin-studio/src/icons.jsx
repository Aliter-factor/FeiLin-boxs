import React from 'react';

const P = {
  home: <path d="M3.5 10.5 12 3.5l8.5 7V20a1 1 0 0 1-1 1h-4.6v-6h-5.8v6H4.5a1 1 0 0 1-1-1z" />,
  search: (
    <>
      <circle cx="11" cy="11" r="6.6" />
      <path d="m16 16 4.6 4.6" />
    </>
  ),
  compass: (
    <>
      <circle cx="12" cy="12" r="8.6" />
      <path d="m15.4 8.6-1.9 4.9-4.9 1.9 1.9-4.9z" />
    </>
  ),
  tv: (
    <>
      <rect x="2.8" y="5" width="18.4" height="12.6" rx="2.2" />
      <path d="m8.5 21 3.5-3.4 3.5 3.4M8 2.6l4 2.4 4-2.4" />
    </>
  ),
  bookmark: <path d="M6 3.5h12a1 1 0 0 1 1 1v16.2L12 16.4l-7 4.3V4.5a1 1 0 0 1 1-1z" />,
  bookmarkFill: <path d="M6 3.5h12a1 1 0 0 1 1 1v16.2L12 16.4l-7 4.3V4.5a1 1 0 0 1 1-1z" fill="currentColor" />,
  settings: (
    <>
      <path d="M4 7h9M17 7h3M4 17h3M11 17h9M4 12h3M11 12h9" />
      <circle cx="15" cy="7" r="2.2" />
      <circle cx="9" cy="17" r="2.2" />
      <circle cx="9" cy="12" r="2.2" />
    </>
  ),
  play: <path d="M7.5 5.2v13.6a.8.8 0 0 0 1.2.7l11-6.8a.8.8 0 0 0 0-1.4l-11-6.8a.8.8 0 0 0-1.2.7z" fill="currentColor" stroke="none" />,
  pause: (
    <>
      <rect x="6.5" y="5" width="4" height="14" rx="1.2" fill="currentColor" stroke="none" />
      <rect x="13.5" y="5" width="4" height="14" rx="1.2" fill="currentColor" stroke="none" />
    </>
  ),
  prev: (
    <>
      <path d="M6 5.5v13" />
      <path d="M19 6.2v11.6a.7.7 0 0 1-1.1.6L9 12.6a.7.7 0 0 1 0-1.2l8.9-5.8a.7.7 0 0 1 1.1.6z" fill="currentColor" stroke="none" />
    </>
  ),
  next: (
    <>
      <path d="M18 5.5v13" />
      <path d="M5 6.2v11.6a.7.7 0 0 0 1.1.6l8.9-5.8a.7.7 0 0 0 0-1.2L6.1 5.6A.7.7 0 0 0 5 6.2z" fill="currentColor" stroke="none" />
    </>
  ),
  volume: (
    <>
      <path d="M4 9.6v4.8h3.4l4.6 4V5.6l-4.6 4z" />
      <path d="M15.4 9a4.2 4.2 0 0 1 0 6M18.1 6.4a8 8 0 0 1 0 11.2" />
    </>
  ),
  mute: (
    <>
      <path d="M4 9.6v4.8h3.4l4.6 4V5.6l-4.6 4z" />
      <path d="m15.5 9.5 5 5M20.5 9.5l-5 5" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.6v2.1M12 19.3v2.1M2.6 12h2.1M19.3 12h2.1M5.4 5.4l1.5 1.5M17.1 17.1l1.5 1.5M18.6 5.4l-1.5 1.5M6.9 17.1l-1.5 1.5" />
    </>
  ),
  fastForward: (
    <>
      <path d="M3.6 6.4v11.2L11 12z" />
      <path d="M12.6 6.4v11.2L20 12z" />
    </>
  ),
  fullscreen: <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />,
  exitFullscreen: <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />,
  pip: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <rect x="12" y="11" width="7" height="5.5" rx="1" fill="currentColor" stroke="none" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="10.4" width="14" height="10" rx="2.2" />
      <path d="M8.2 10.4V7.6a3.8 3.8 0 0 1 7.6 0v2.8" />
    </>
  ),
  lockOpen: (
    <>
      <rect x="5" y="10.4" width="14" height="10" rx="2.2" />
      <path d="M8.2 10.4V7.6a3.8 3.8 0 0 1 7.4-1.3" />
    </>
  ),
  cast: (
    <>
      <path d="M4 8.4V6.2A1.7 1.7 0 0 1 5.7 4.5h12.6A1.7 1.7 0 0 1 20 6.2v11.6a1.7 1.7 0 0 1-1.7 1.7h-4.2" />
      <path d="M4 12.2a7.8 7.8 0 0 1 7.8 7.8M4 16a4 4 0 0 1 4 4" />
      <circle cx="4.4" cy="19.8" r="0.9" fill="currentColor" stroke="none" />
    </>
  ),
  chevronLeft: <path d="m14.5 5.5-6.5 6.5 6.5 6.5" />,
  chevronRight: <path d="m9.5 5.5 6.5 6.5-6.5 6.5" />,
  chevronDown: <path d="m5.5 9.5 6.5 6.5 6.5-6.5" />,
  chevronUp: <path d="m5.5 14.5 6.5-6.5 6.5 6.5" />,
  arrowLeft: <path d="M19 12H5M11 6l-6 6 6 6" />,
  arrowRight: <path d="M5 12h14M13 6l6 6-6 6" />,
  refresh: (
    <>
      <path d="M20 11a8 8 0 0 0-14.6-4.2L4 8.5" />
      <path d="M4 4v4.5h4.5M4 13a8 8 0 0 0 14.6 4.2L20 15.5" />
      <path d="M20 20v-4.5h-4.5" />
    </>
  ),
  heart: <path d="M12 20.4s-7.8-4.6-7.8-10.3A4.4 4.4 0 0 1 12 7.2a4.4 4.4 0 0 1 7.8 2.9c0 5.7-7.8 10.3-7.8 10.3z" />,
  heartFill: <path d="M12 20.4s-7.8-4.6-7.8-10.3A4.4 4.4 0 0 1 12 7.2a4.4 4.4 0 0 1 7.8 2.9c0 5.7-7.8 10.3-7.8 10.3z" fill="currentColor" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="8.6" />
      <path d="M12 7.2V12l3.2 2" />
    </>
  ),
  trash: <path d="M4.5 6.5h15M9.5 6.5V4.2h5v2.3M6.5 6.5l.9 13a1 1 0 0 0 1 .9h7.2a1 1 0 0 0 1-.9l.9-13M10 10.5v6M14 10.5v6" />,
  x: <path d="m6 6 12 12M18 6 6 18" />,
  plus: <path d="M12 5v14M5 12h14" />,
  check: <path d="m5 12.5 4.5 4.5L19 7" />,
  link: (
    <>
      <path d="M10 14a4.2 4.2 0 0 0 6 0l3-3a4.2 4.2 0 0 0-6-6l-1.2 1.2" />
      <path d="M14 10a4.2 4.2 0 0 0-6 0l-3 3a4.2 4.2 0 0 0 6 6l1.2-1.2" />
    </>
  ),
  external: <path d="M13.5 4.5H19.5v6M19.5 4.5 11 13M17.5 13.5V19a1 1 0 0 1-1 1H5.5a1 1 0 0 1-1-1V7.5a1 1 0 0 1 1-1H10" />,
  sparkle: (
    <>
      <path d="M11 3.8 12.7 8.3 17.2 10l-4.5 1.7L11 16.2l-1.7-4.5L4.8 10l4.5-1.7z" />
      <path d="m18.2 15 .8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" />
    </>
  ),
  episodes: <path d="M4 6.5h11M4 12h11M4 17.5h7M18.5 9.5v8M15.5 13.5l6-2.4v5.6l-6-2.4z" />,
  sliders: (
    <>
      <path d="M4 6h10M18 6h2M4 12h3M11 12h9M4 18h7M15 18h5" />
      <circle cx="16" cy="6" r="2" />
      <circle cx="9" cy="12" r="2" />
      <circle cx="13" cy="18" r="2" />
    </>
  ),
  film: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2.2" />
      <path d="M7.5 4v16M16.5 4v16M3 9h4.5M3 15h4.5M16.5 9H21M16.5 15H21" />
    </>
  ),
  reel: (
    <>
      <circle cx="12" cy="12" r="8.8" />
      <circle cx="12" cy="12" r="2.1" />
      <circle cx="12" cy="6.8" r="1.5" />
      <circle cx="16.6" cy="14.6" r="1.5" />
      <circle cx="7.4" cy="14.6" r="1.5" />
    </>
  ),
  activity: <path d="M3 12.5h4l2.4-6.5 4.4 12.5 2.4-6h4.8" />,
  loader: <path d="M12 3.5a8.5 8.5 0 1 0 8.5 8.5" />,
  alert: (
    <>
      <path d="M12 4 2.8 19.5h18.4z" />
      <path d="M12 10v4.5M12 17.2v.3" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="8.8" />
      <path d="M12 11v5M12 7.7v.3" />
    </>
  ),
  more: (
    <>
      <circle cx="5.5" cy="12" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="18.5" cy="12" r="1.3" fill="currentColor" stroke="none" />
    </>
  ),
  minimize: <path d="M5.5 12h13" />,
  maximize: <rect x="5.5" y="5.5" width="13" height="13" rx="1.4" />,
  restore: (
    <>
      <rect x="4.5" y="8" width="11.5" height="11.5" rx="1.4" />
      <path d="M8.5 8V6a1.5 1.5 0 0 1 1.5-1.5h7.5A1.5 1.5 0 0 1 19 6v7.5a1.5 1.5 0 0 1-1.5 1.5H16" />
    </>
  ),
  close: <path d="m6.5 6.5 11 11M17.5 6.5l-11 11" />,
  palette: (
    <>
      <path d="M12 3.4a8.6 8.6 0 1 0 0 17.2c1.2 0 1.9-.8 1.9-1.8 0-.6-.2-1-.5-1.4-.3-.4-.4-.8-.4-1.2 0-1 .8-1.8 1.8-1.8h2.1a3.6 3.6 0 0 0 3.6-3.6c0-4.2-3.8-7.4-8.5-7.4z" />
      <circle cx="7.6" cy="11" r="1" fill="currentColor" stroke="none" />
      <circle cx="10.2" cy="7.4" r="1" fill="currentColor" stroke="none" />
      <circle cx="14.4" cy="7.4" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  database: (
    <>
      <ellipse cx="12" cy="6" rx="7.5" ry="3" />
      <path d="M4.5 6v6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3V6M4.5 12v6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-6" />
    </>
  ),
  plug: <path d="M9 3.5v4M15 3.5v4M6.5 7.5h11v3.2a5.5 5.5 0 0 1-11 0zM12 16.2v4.3" />,
  bot: (
    <>
      <rect x="4" y="7.5" width="16" height="11.5" rx="3" />
      <path d="M12 3.5v4M8.5 12.6v1.2M15.5 12.6v1.2M2 12v3M22 12v3" />
    </>
  ),
  grid: (
    <>
      <rect x="4" y="4" width="6.5" height="6.5" rx="1.3" />
      <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.3" />
      <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.3" />
      <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.3" />
    </>
  ),
  list: <path d="M8.5 6.5h11M8.5 12h11M8.5 17.5h11M4.5 6.5h.3M4.5 12h.3M4.5 17.5h.3" />,
  star: <path d="m12 3.8 2.5 5.3 5.8.8-4.2 4 1 5.7-5.1-2.7-5.1 2.7 1-5.7-4.2-4 5.8-.8z" />,
  starFill: <path d="m12 3.8 2.5 5.3 5.8.8-4.2 4 1 5.7-5.1-2.7-5.1 2.7 1-5.7-4.2-4 5.8-.8z" fill="currentColor" />,
  flag: <path d="M6 21V4M6 4.5h11l-2.4 4 2.4 4H6" />,
  moon: <path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z" />,
  keyboard: (
    <>
      <rect x="2.5" y="6" width="19" height="12" rx="2.2" />
      <path d="M6.5 10h.3M10 10h.3M13.5 10h.3M17 10h.3M7.5 14h9" />
    </>
  ),
  folder: <path d="M3.5 6.5a1.5 1.5 0 0 1 1.5-1.5h4l2 2.2h8A1.5 1.5 0 0 1 20.5 8.7v8.8a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5z" />,
  bolt: <path d="M13 3 5.5 13.2h5.2L10 21l7.5-10.2h-5.2z" />,
  eye: (
    <>
      <path d="M2.5 12S6 5.8 12 5.8 21.5 12 21.5 12 18 18.2 12 18.2 2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="2.8" />
    </>
  ),
  dna: <path d="M7 3.5c0 5 10 5 10 10s-10 5-10 7M17 3.5c0 5-10 5-10 10s10 5 10 7M8.5 7.5h7M8.5 16.5h7" />,
  download: (
    <>
      <path d="M12 3.8v11.4M7.5 10.8 12 15.3l4.5-4.5" />
      <path d="M4.5 16.5v2.2a1.5 1.5 0 0 0 1.5 1.5h12a1.5 1.5 0 0 0 1.5-1.5v-2.2" />
    </>
  ),
  camera: (
    <>
      <path d="M4 8.2A1.7 1.7 0 0 1 5.7 6.5h2.1l1.2-2h6l1.2 2h2.1A1.7 1.7 0 0 1 20 8.2v9.1a1.7 1.7 0 0 1-1.7 1.7H5.7A1.7 1.7 0 0 1 4 17.3z" />
      <circle cx="12" cy="12.4" r="3.4" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="8.6" />
      <path d="M3.6 12h16.8M12 3.4c2.5 2.3 3.9 5.2 3.9 8.6s-1.4 6.3-3.9 8.6c-2.5-2.3-3.9-5.2-3.9-8.6s1.4-6.3 3.9-8.6z" />
    </>
  ),
  wifi: (
    <>
      <path d="M3.2 9.5a13.4 13.4 0 0 1 17.6 0M6.2 12.9a8.7 8.7 0 0 1 11.6 0M9.2 16.2a4.2 4.2 0 0 1 5.6 0" />
      <circle cx="12" cy="19.4" r="1" fill="currentColor" stroke="none" />
    </>
  ),
};

export function Icon({ name, size = 18, stroke = 1.8, className, style, ...rest }) {
  const node = P[name];
  if (!node) return null;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      style={style}
      aria-hidden="true"
      {...rest}
    >
      {node}
    </svg>
  );
}

/** 菲林放映室的 App 图标：菲林小猫 + 胶片环 + 发光播放键（由生图模型绘制） */
export function Logo({ size = 34 }) {
  return (
    <img
      className="app-logo-img"
      src="./assets/img/feilin-app-icon.png"
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      draggable={false}
      style={{ width: size, height: size }}
    />
  );
}