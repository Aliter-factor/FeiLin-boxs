import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { IPC } from '@shared/ipc'
import type {
  AiFrame,
  AiSummaryInput,
  AiSummaryResult,
  AppInfo,
  AppSettings,
  CategoryBucket,
  CategoryFilter,
  CategoryPage,
  ConfigSource,
  SourcePresetInfo,
  ExternalVideo,
  FavoriteItem,
  HistoryItem,
  HomeSection,
  LibrarySnapshot,
  LiveResult,
  LiveResolved,
  LiveHealth,
  MediaProbeResult,
  PlayerInfo,
  ParseInfo,
  ParseResult,
  ParseTestResult,
  SearchOptions,
  SearchProgress,
  SearchResponse,
  Site,
  TestResult,
  VideoAssocStatus,
  VodDetail
} from '@shared/types'

const api = {
  info: (): Promise<AppInfo> => ipcRenderer.invoke(IPC.appInfo),
  openExternal: (url: string): Promise<void> => ipcRenderer.invoke(IPC.openExternal, url),
  /** 窗口整体全屏（隐藏标题栏与任务栏），多屏观赛全屏用 */
  setFullscreen: (flag: boolean): Promise<boolean> =>
    ipcRenderer.invoke(IPC.windowFullscreen, Boolean(flag)),

  win: {
    minimize: (): void => ipcRenderer.send(IPC.windowMinimize),
    toggleMaximize: (): Promise<boolean> => ipcRenderer.invoke(IPC.windowToggleMaximize),
    close: (): void => ipcRenderer.send(IPC.windowClose),
    isMaximized: (): Promise<boolean> => ipcRenderer.invoke(IPC.windowIsMaximized),
    // 无边框且不保留原生 thickFrame（消除顶部白色描边）后，由主进程按光标位置手动改窗口大小
    beginResize: (edge: string): void => ipcRenderer.send(IPC.windowResizeBegin, String(edge || '')),
    endResize: (): void => ipcRenderer.send(IPC.windowResizeEnd),
    onMaximizeChange: (cb: (flag: boolean) => void): (() => void) => {
      const listener = (_e: unknown, flag: boolean): void => cb(Boolean(flag))
      ipcRenderer.on(IPC.windowMaximized, listener)
      return () => {
        ipcRenderer.removeListener(IPC.windowMaximized, listener)
      }
    }
  },

  // 外部视频：双击 / 打开方式 / 第二实例转发 / 拖拽 / 系统选择框 / 默认播放器登记
  external: {
    supported: process.platform === 'win32',
    platform: process.platform,
    /** 取走启动时排队的外部视频，并告知主进程渲染进程已就绪 */
    take: (): Promise<ExternalVideo[]> => ipcRenderer.invoke(IPC.externalTake),
    onOpen: (cb: (videos: ExternalVideo[]) => void): (() => void) => {
      const listener = (_e: unknown, videos: ExternalVideo[]): void => cb(Array.isArray(videos) ? videos : [])
      ipcRenderer.on(IPC.externalOpen, listener)
      return () => {
        ipcRenderer.removeListener(IPC.externalOpen, listener)
      }
    },
    pick: (): Promise<ExternalVideo[]> => ipcRenderer.invoke(IPC.externalPick),
    describe: (paths: string[]): Promise<ExternalVideo[]> =>
      ipcRenderer.invoke(IPC.externalDescribe, Array.isArray(paths) ? paths : []),
    pathForFile: (file: File): string => {
      try {
        return webUtils.getPathForFile(file) || ''
      } catch {
        return ''
      }
    },
    status: (): Promise<VideoAssocStatus> => ipcRenderer.invoke(IPC.externalStatus),
    applyDefault: (): Promise<VideoAssocStatus> => ipcRenderer.invoke(IPC.externalApplyDefault),
    openDefaultSettings: (): Promise<void> => ipcRenderer.invoke(IPC.externalOpenDefaultSettings)
  },

  settings: {
    get: (): Promise<AppSettings> => ipcRenderer.invoke(IPC.settingsGet),
    set: (patch: Partial<AppSettings>): Promise<AppSettings> =>
      ipcRenderer.invoke(IPC.settingsSet, patch)
  },

  sources: {
    list: (): Promise<ConfigSource[]> => ipcRenderer.invoke(IPC.sourcesList),
    add: (input: { name?: string; url: string; kind?: 'url' | 'file' }): Promise<ConfigSource> =>
      ipcRenderer.invoke(IPC.sourcesAdd, input),
    update: (
      id: string,
      patch: Partial<Pick<ConfigSource, 'name' | 'url' | 'enabled'>>
    ): Promise<ConfigSource> => ipcRenderer.invoke(IPC.sourcesUpdate, id, patch),
    remove: (id: string): Promise<void> => ipcRenderer.invoke(IPC.sourcesRemove, id),
    sync: (id: string): Promise<ConfigSource> => ipcRenderer.invoke(IPC.sourcesSync, id),
    syncAll: (): Promise<ConfigSource[]> => ipcRenderer.invoke(IPC.sourcesSyncAll),
    pickFile: (): Promise<string | null> => ipcRenderer.invoke(IPC.sourcesPickFile),
    presets: (): Promise<SourcePresetInfo[]> => ipcRenderer.invoke(IPC.sourcesPresets),
    addPreset: (id: string): Promise<ConfigSource> => ipcRenderer.invoke(IPC.sourcesAddPreset, id)
  },

  sites: {
    list: (): Promise<Site[]> => ipcRenderer.invoke(IPC.sitesList),
    setEnabled: (key: string, enabled: boolean): Promise<void> =>
      ipcRenderer.invoke(IPC.sitesSetEnabled, key, enabled),
    setAllEnabled: (keys: string[], enabled: boolean): Promise<void> =>
      ipcRenderer.invoke(IPC.sitesSetAllEnabled, keys, enabled),
    test: (key: string): Promise<TestResult> => ipcRenderer.invoke(IPC.sitesTest, key)
  },

  search: {
    run: (wd: string, options?: SearchOptions): Promise<SearchResponse> =>
      ipcRenderer.invoke(IPC.searchRun, wd, options),
    cancel: (): Promise<void> => ipcRenderer.invoke(IPC.searchCancel),
    /** 订阅进度事件，返回取消订阅的函数 */
    onProgress: (cb: (progress: SearchProgress) => void): (() => void) => {
      const listener = (_e: unknown, progress: SearchProgress): void => cb(progress)
      ipcRenderer.on(IPC.searchProgress, listener)
      return () => {
        ipcRenderer.removeListener(IPC.searchProgress, listener)
      }
    }
  },

  detail: {
    get: (siteKey: string, vodId: string): Promise<VodDetail> =>
      ipcRenderer.invoke(IPC.detailGet, siteKey, vodId)
  },

  category: {
    list: (): Promise<CategoryBucket[]> => ipcRenderer.invoke(IPC.categoryList),
    browse: (bucket: string, sub = '', page = 1, filter?: CategoryFilter): Promise<CategoryPage> =>
      ipcRenderer.invoke(IPC.categoryBrowse, bucket, sub, page, filter)
  },

  home: {
    /** 首页内容位。force=true 时忽略 10 分钟缓存重新拉 */
    sections: (force = false): Promise<HomeSection[]> =>
      ipcRenderer.invoke(IPC.homeSections, force)
  },

  live: {
    load: (force = false): Promise<LiveResult> => ipcRenderer.invoke(IPC.liveLoad, force),
    resolve: (url: string): Promise<LiveResolved> => ipcRenderer.invoke(IPC.liveResolve, url),
    health: (): Promise<Record<string, LiveHealth>> => ipcRenderer.invoke(IPC.liveHealth),
    probe: (
      urls: string[],
      options?: { timeout?: number; force?: boolean }
    ): Promise<Record<string, LiveHealth>> => ipcRenderer.invoke(IPC.liveProbe, urls, options),
    clearHealth: (): Promise<Record<string, LiveHealth>> => ipcRenderer.invoke(IPC.liveClearHealth)
  },

  media: {
    /** 点播线路测速：返回每个地址的连通性、首字节耗时与吞吐 */
    probe: (
      urls: string[],
      options?: { timeout?: number; maxBytes?: number }
    ): Promise<Record<string, MediaProbeResult>> => ipcRenderer.invoke(IPC.mediaProbe, urls, options)
  },

  library: {
    get: (): Promise<LibrarySnapshot> => ipcRenderer.invoke(IPC.libraryGet),
    toggleFavorite: (input: Omit<FavoriteItem, 'addedAt'>): Promise<{ favorited: boolean }> =>
      ipcRenderer.invoke(IPC.libraryToggleFavorite, input),
    removeFavorite: (key: string): Promise<void> =>
      ipcRenderer.invoke(IPC.libraryRemoveFavorite, key),
    clearFavorites: (): Promise<void> => ipcRenderer.invoke(IPC.libraryClearFavorites),
    record: (input: Omit<HistoryItem, 'updatedAt'>): Promise<void> =>
      ipcRenderer.invoke(IPC.libraryRecord, input),
    /** key 是归一化片名（HistoryGroup.key），会删掉这部片在所有源上的记录 */
    removeHistory: (key: string): Promise<void> => ipcRenderer.invoke(IPC.libraryRemoveHistory, key),
    clearHistory: (): Promise<void> => ipcRenderer.invoke(IPC.libraryClearHistory)
  },

  player: {
    detect: (): Promise<PlayerInfo[]> => ipcRenderer.invoke(IPC.playerDetect),
    open: (url: string, title: string): Promise<{ player: string; args: string[] }> =>
      ipcRenderer.invoke(IPC.playerOpen, url, title)
  },

  cast: {
    discover: (options?: { timeout?: number }): Promise<{ ok: boolean; devices: unknown[]; error?: string }> =>
      ipcRenderer.invoke('cast:discover', options ?? {}),
    play: (input: Record<string, unknown>): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke('cast:play', input ?? {}),
    stop: (input: Record<string, unknown>): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('cast:stop', input ?? {})
  },

  parse: {
    list: (): Promise<ParseInfo[]> => ipcRenderer.invoke(IPC.parseList),
    /** 网页型地址走解析换直链；直链会原样返回（direct=true） */
    resolve: (url: string, options?: { flag?: string; prefer?: string }): Promise<ParseResult> =>
      ipcRenderer.invoke(IPC.parseResolve, url, options ?? {}),
    test: (url: string, target?: string): Promise<ParseTestResult> =>
      ipcRenderer.invoke(IPC.parseTest, url, target),
    add: (input: {
      name?: string
      type?: number
      url: string
      flags?: string[]
    }): Promise<ParseInfo[]> => ipcRenderer.invoke(IPC.parseAdd, input),
    remove: (url: string): Promise<ParseInfo[]> => ipcRenderer.invoke(IPC.parseRemove, url),
    resetStats: (): Promise<ParseInfo[]> => ipcRenderer.invoke(IPC.parseResetStats)
  },

  ai: {
    summarize: (input: AiSummaryInput): Promise<AiSummaryResult> =>
      ipcRenderer.invoke(IPC.aiSummary, input),
    /** frames 是渲染进程从 <video> 抽的帧，走 IPC 传给主进程拼成多模态请求 */
    summarizeVisual: (input: AiSummaryInput, frames: AiFrame[]): Promise<AiSummaryResult> =>
      ipcRenderer.invoke(IPC.aiSummaryVisual, input, frames)
  }
}

export type DesktopApi = typeof api

contextBridge.exposeInMainWorld('api', api)