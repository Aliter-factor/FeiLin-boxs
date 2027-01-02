/**
 * 移动端 `window.api` 桥接实现。
 *
 * 桌面版里渲染进程通过 preload 的 IPC 调主进程 services；移动端没有主进程，
 * 这里把同一批 services 直接搬进 WebView 运行：
 *   - 网络层 http.ts 走 fetch（CapacitorHttp 全局补丁接管，绕过 CORS）
 *   - 落盘 store.ts 走 fs shim（localStorage）
 *   - 桌面专属能力（外部播放器探测 / 系统代理 / 本地文件对话框）降级处理
 *
 * 导出方法签名与 src/preload/index.ts 的 api 对象一一对齐。
 */
import type {
  AiFrame,
  AiSummaryInput,
  AppInfo,
  SearchOptions,
  SearchProgress
} from '@shared/types'
import { summarizeEpisode, summarizeEpisodeVisual } from '../../src/main/services/ai'
import { browseCategory, clearCategoryCache, listCategories } from '../../src/main/services/category'
import { getVodDetail } from '../../src/main/services/detail'
import { listHomeSections, clearHomeCache } from '../../src/main/services/home'
import { clearLiveCache, loadLive } from '../../src/main/services/live'
import { resolveRoomUrl } from '../../src/main/services/streamResolve'
import { clearHealth, getHealth, probeLines } from '../../src/main/services/liveHealth'
import { probeMedia } from '../../src/main/services/mediaProbe'
import {
  clearFavorites,
  clearHistory,
  getLibrary,
  recordHistory,
  removeFavorite,
  removeHistoryGroup,
  toggleFavorite
} from '../../src/main/services/library'
import {
  addParse,
  listParses,
  removeParse,
  resetParseStats,
  resolvePlayUrl,
  testParse
} from '../../src/main/services/parse'
import {
  addPreset,
  ensureBundledSources,
  listPresets,
  refreshBundledLiveSources,
  refreshBundledPreset
} from '../../src/main/services/presets'
import { cancelSearch, searchAll } from '../../src/main/services/search'
import { getSettings, saveSettings } from '../../src/main/services/settings'
import { getSites, setSiteEnabled, setSitesEnabled, testSite } from '../../src/main/services/sites'
import {
  addSource,
  hydrate,
  listSources,
  removeSource,
  syncAll,
  syncSource,
  updateSource
} from '../../src/main/services/sources'
import { flushStore } from '../../src/main/services/store'

declare const __APP_VERSION__: string

/** 启动时装配一次：等价于桌面版 app.whenReady 里的 hydrate() + ensureBundledSources() */
const backendReady = (async (): Promise<void> => {
  // 老安装包里的订阅只有旧的直播源，先补齐再回填缓存，否则这次启动仍会用旧列表
  await refreshBundledLiveSources()
  // 老安装包里的内置订阅可能是已经失效的一批站点：按版本号换成当前可用的预设再回填缓存
  await refreshBundledPreset()
  await hydrate()
  await ensureBundledSources()
  clearHomeCache()
  clearCategoryCache()
  clearLiveCache()
})().catch((err) => {
  console.error('[mobile] 后端初始化失败', err)
})

/** 与后端写盘节奏对齐：页面进后台/关闭前把防抖中的数据刷下去 */
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') void flushStore()
})
window.addEventListener('pagehide', () => {
  void flushStore()
})

/* ── 搜索进度事件（对应桌面版 webContents.send 的那一路） ─────────────── */
type ProgressListener = (p: SearchProgress) => void
const progressListeners = new Set<ProgressListener>()

function emitProgress(p: SearchProgress): void {
  progressListeners.forEach((cb) => {
    try {
      cb(p)
    } catch (err) {
      console.error('[mobile] progress listener error', err)
    }
  })
}

/* ── 本地文件选择：用 <input type=file> 读进虚拟 FS，返回虚拟路径 ──────── */
async function pickConfigFile(): Promise<string | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.json,application/json,.txt'
    input.onchange = (): void => {
      const file = input.files?.[0]
      if (!file) {
        resolve(null)
        return
      }
      void file.text().then((text) => {
        // persist 同步执行才能保证后续 readFile 读到；localStorage 是同步 API
        try {
          localStorage.setItem('tvboxfs:/__data/imports/' + file.name, text)
          resolve('/__data/imports/' + file.name)
        } catch (err) {
          console.error('[mobile] 本地配置写入失败', err)
          resolve(null)
        }
      })
    }
    input.oncancel = (): void => resolve(null)
    input.click()
  })
}

function openExternalMobile(url: string): void {
  if (!/^https?:\/\//i.test(url)) return
  // Capacitor WebView 里 window.open 会被拦在本壳内；有 native bridge 时走系统浏览器
  const bridge = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor
  if (bridge?.isNativePlatform?.()) {
    const w = window.open(url, '_blank')
    if (!w) location.href = url
    return
  }
  window.open(url, '_blank', 'noopener')
}

const appInfo: AppInfo = {
  version: __APP_VERSION__,
  electron: '-',
  chrome: navigator.userAgent,
  node: '-',
  platform: 'mobile webview',
  userData: '/__data'
}

/** 原生投屏插件（Android CastPlugin：SSDP 发现 DLNA 电视 + AVTransport SOAP）；非原生环境返回 null */
function castPlugin(): any {
  try {
    const cap = (globalThis as any).Capacitor
    if (!cap) return null
    if (cap.Plugins && cap.Plugins.Cast) return cap.Plugins.Cast
    if (typeof cap.registerPlugin === 'function') return cap.registerPlugin('Cast')
  } catch {
    /* ignore */
  }
  return null
}

export const mobileApi = {
  info: async (): Promise<AppInfo> => appInfo,
  openExternal: async (url: string): Promise<void> => {
    openExternalMobile(url)
  },

  settings: {
    get: async () => {
      await backendReady
      return getSettings()
    },
    set: async (patch: Parameters<typeof saveSettings>[0]) => {
      await backendReady
      return saveSettings(patch)
    }
  },

  sources: {
    list: async () => {
      await backendReady
      return listSources()
    },
    add: async (input: { name?: string; url: string; kind?: 'url' | 'file' }) => {
      await backendReady
      const result = await addSource(input)
      clearLiveCache()
      clearCategoryCache()
      clearHomeCache()
      return result
    },
    update: async (
      id: string,
      patch: Partial<Pick<import('@shared/types').ConfigSource, 'name' | 'url' | 'enabled'>>
    ) => {
      await backendReady
      const result = await updateSource(id, patch)
      clearLiveCache()
      clearCategoryCache()
      clearHomeCache()
      return result
    },
    remove: async (id: string) => {
      await backendReady
      await removeSource(id)
      clearLiveCache()
      clearCategoryCache()
      clearHomeCache()
    },
    sync: async (id: string) => {
      await backendReady
      const result = await syncSource(id)
      clearLiveCache()
      clearCategoryCache()
      clearHomeCache()
      return result
    },
    syncAll: async () => {
      await backendReady
      const result = await syncAll()
      clearLiveCache()
      clearCategoryCache()
      clearHomeCache()
      return result
    },
    pickFile: async (): Promise<string | null> => pickConfigFile(),
    presets: async () => {
      await backendReady
      return listPresets()
    },
    addPreset: async (id: string) => {
      await backendReady
      const result = await addPreset(id)
      clearLiveCache()
      clearCategoryCache()
      clearHomeCache()
      return result
    }
  },

  sites: {
    list: async () => {
      await backendReady
      return getSites()
    },
    setEnabled: async (key: string, enabled: boolean) => {
      await backendReady
      return setSiteEnabled(key, enabled)
    },
    setAllEnabled: async (keys: string[], enabled: boolean) => {
      await backendReady
      return setSitesEnabled(keys, enabled)
    },
    test: async (key: string) => {
      await backendReady
      return testSite(key)
    }
  },

  search: {
    run: async (wd: string, options?: SearchOptions) => {
      await backendReady
      return searchAll(wd, options ?? {}, (result, done, total) => {
        emitProgress({ wd, done, total, result })
      })
    },
    cancel: async () => {
      cancelSearch()
    },
    onProgress: (cb: (progress: SearchProgress) => void) => {
      progressListeners.add(cb)
      return () => {
        progressListeners.delete(cb)
      }
    }
  },

  detail: {
    get: async (siteKey: string, vodId: string) => {
      await backendReady
      return getVodDetail(siteKey, vodId)
    }
  },

  category: {
    list: async () => {
      await backendReady
      return listCategories()
    },
    browse: async (bucket: string, sub = '', page = 1, filter?: { year?: string; area?: string }) => {
      await backendReady
      return browseCategory(bucket, sub, page, filter)
    }
  },

  home: {
    sections: async (force = false) => {
      await backendReady
      return listHomeSections(force)
    }
  },

  live: {
    load: async (force = false) => {
      await backendReady
      return loadLive(force)
    },
    resolve: async (url: string) => resolveRoomUrl(url),
    health: async () => getHealth(),
    probe: async (urls: string[], options?: { timeout?: number; force?: boolean }) =>
      probeLines(Array.isArray(urls) ? urls : [], options ?? {}),
    clearHealth: async () => clearHealth()
  },

  media: {
    probe: async (urls: string[], options?: { timeout?: number; maxBytes?: number }) =>
      probeMedia(Array.isArray(urls) ? urls : [], options ?? {})
  },

  library: {
    get: async () => {
      await backendReady
      return getLibrary()
    },
    toggleFavorite: async (input: Omit<import('@shared/types').FavoriteItem, 'addedAt'>) =>
      toggleFavorite(input),
    removeFavorite: async (key: string) => removeFavorite(key),
    clearFavorites: async () => clearFavorites(),
    record: async (input: Omit<import('@shared/types').HistoryItem, 'updatedAt'>) => {
      await recordHistory(input)
    },
    removeHistory: async (key: string) => removeHistoryGroup(key),
    clearHistory: async () => clearHistory()
  },

  player: {
    // 移动端没有「外部播放器」概念：内嵌 ArtPlayer 播放
    detect: async () => [],
    open: async () => {
      throw new Error('移动端暂不支持调用外部播放器，请使用内嵌播放')
    }
  },

  cast: {
    // DLNA 投屏：走原生 CastPlugin（SSDP 发现 MediaRenderer，再 SetAVTransportURI + Play）
    discover: async (options?: { timeout?: number }) => {
      const plugin = castPlugin()
      if (!plugin) return { ok: false, devices: [], error: '当前环境不支持投屏' }
      try {
        return await plugin.discover(options ?? {})
      } catch (err) {
        return { ok: false, devices: [], error: String((err as any)?.message || err || '搜索失败') }
      }
    },
    play: async (input: { device?: unknown; controlUrl?: string; url: string; title?: string }) => {
      const plugin = castPlugin()
      if (!plugin) return { ok: false, error: '当前环境不支持投屏' }
      try {
        return await plugin.play(input ?? {})
      } catch (err) {
        return { ok: false, error: String((err as any)?.message || err || '投屏失败') }
      }
    },
    stop: async (input: { device?: unknown; controlUrl?: string }) => {
      const plugin = castPlugin()
      if (!plugin) return { ok: true }
      try {
        return await plugin.stop(input ?? {})
      } catch (err) {
        return { ok: false, error: String((err as any)?.message || err || '停止失败') }
      }
    }
  },

  parse: {
    list: async () => {
      await backendReady
      return listParses()
    },
    resolve: async (url: string, options?: { flag?: string; prefer?: string }) =>
      resolvePlayUrl(url, options ?? {}),
    test: async (url: string, target?: string) => testParse(url, target),
    add: async (input: { name?: string; type?: number; url: string; flags?: string[] }) =>
      addParse(input),
    remove: async (url: string) => removeParse(url),
    resetStats: async () => resetParseStats()
  },

  ai: {
    summarize: async (input: AiSummaryInput) => summarizeEpisode(input),
    summarizeVisual: async (input: AiSummaryInput, frames: AiFrame[]) =>
      summarizeEpisodeVisual(input, frames)
  }
}

export type MobileApi = typeof mobileApi
