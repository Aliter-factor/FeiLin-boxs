import { create } from 'zustand';
import { api, bridge, errorText } from './api';
import { hexToRgb, isDarkText } from './format';

export const ACCENTS = [
  { id: 'amber', name: '放映金', hex: '#FFB224', note: '放映机灯丝的颜色，默认' },
  { id: 'tomato', name: '胶片红', hex: '#FF5A43', note: '片尾字幕的暖红' },
  { id: 'jade', name: '夜场青', hex: '#3FD4BC', note: '午夜场散场灯' },
  { id: 'lilac', name: '紫幕', hex: '#B993FF', note: '丝绒幕布的高光' },
];

export const DEFAULT_UI = {
  accent: 'amber',
  density: 'comfortable',
  sidebarCollapsed: false,
  mascotOn: true,
  mascotSet: 'auto',
  mascotAnimOpen: 'auto', // 展开状态（控制栏唤出时）动画组
  mascotAnimIdle: 'nap', // 待机状态（控制栏收起后）动画组
  reduceMotion: false,
  searchLimit: 30,
  searchView: 'grid',
  browseView: 'grid',
  // 跳过片头片尾：秒数从 0 起算片头、从结尾倒算片尾；只影响播放器内进度
  skipIntro: true,
  skipIntroSec: 90,
  skipOutro: true,
  skipOutroSec: 60,
  skipAuto: true, // 多集剧集自动跳；关闭后只显示「跳过」按钮
};

export function accentHex(value) {
  const preset = ACCENTS.find((a) => a.id === value || a.hex.toLowerCase() === String(value || '').toLowerCase());
  if (preset) return preset.hex;
  // 旧版设置里遗留的自定义十六进制色（例如早期蓝色）不再沿用，统一回落到「放映金」
  return ACCENTS[0].hex;
}

export function normalizeAccent(value) {
  const preset = ACCENTS.find((a) => a.id === value || a.hex.toLowerCase() === String(value || '').toLowerCase());
  return preset ? preset.id : ACCENTS[0].id;
}

export function applyAccent(value) {
  const hex = accentHex(value);
  const [r, g, b] = hexToRgb(hex);
  const root = document.documentElement;
  root.style.setProperty('--accent', hex);
  root.style.setProperty('--accent-rgb', `${r}, ${g}, ${b}`);
  root.style.setProperty('--accent-ink', isDarkText(hex) ? '#1b1220' : '#fff8ec');
  root.style.setProperty('--accent-soft', `rgba(${r}, ${g}, ${b}, 0.16)`);
  root.style.setProperty('--accent-line', `rgba(${r}, ${g}, ${b}, 0.42)`);
}

let toastSeq = 0;

export const useApp = create((set, get) => ({
  ready: false,
  settings: null,
  info: null,
  toasts: [],
  paletteOpen: false,
  libraryVersion: 0,
  homeCache: null, // { sections, at }

  async boot() {
    try {
      const [settings, info] = await Promise.all([api.settings.get(), api.info()]);
      const merged = { ...DEFAULT_UI, ...settings };
      merged.accent = normalizeAccent(merged.accent);
      applyAccent(merged.accent);
      set({ settings: merged, info, ready: true });
    } catch (err) {
      const merged = { ...DEFAULT_UI };
      applyAccent(merged.accent);
      set({ settings: merged, info: null, ready: true });
      get().toast('读取设置失败：' + errorText(err), 'error');
    }
  },

  async patchSettings(patch) {
    const prev = get().settings || { ...DEFAULT_UI };
    const next = { ...prev, ...patch };
    set({ settings: next });
    if ('accent' in patch) applyAccent(next.accent);
    try {
      const saved = await bridge.settings.set(patch);
      set({ settings: { ...DEFAULT_UI, ...saved } });
      if ('accent' in patch) applyAccent(saved.accent);
      return saved;
    } catch (err) {
      set({ settings: prev });
      if ('accent' in patch) applyAccent(prev.accent);
      get().toast('保存设置失败：' + errorText(err), 'error');
      return prev;
    }
  },

  toggleSidebar() {
    const s = get().settings || { ...DEFAULT_UI };
    get().patchSettings({ sidebarCollapsed: !s.sidebarCollapsed });
  },

  setPaletteOpen(open) {
    set({ paletteOpen: open });
  },

  bumpLibrary() {
    set({ libraryVersion: get().libraryVersion + 1 });
  },

  setHomeCache(sections) {
    set({ homeCache: { sections, at: Date.now() } });
  },

  toast(message, tone = 'info', ms = 3200) {
    const id = ++toastSeq;
    set({ toasts: [...get().toasts.slice(-3), { id, message: String(message), tone }] });
    setTimeout(() => {
      set({ toasts: get().toasts.filter((t) => t.id !== id) });
    }, ms);
    return id;
  },

  dismissToast(id) {
    set({ toasts: get().toasts.filter((t) => t.id !== id) });
  },
}));