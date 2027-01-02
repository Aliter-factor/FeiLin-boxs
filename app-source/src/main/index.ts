import { app, BrowserWindow, dialog, ipcMain, nativeTheme, screen, session, shell } from 'electron'
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { IPC } from '@shared/ipc'
import type { AiFrame, AiSummaryInput, AppInfo, CategoryFilter, FavoriteItem, HistoryItem, SearchOptions, SearchResponse } from '@shared/types'
import { getVodDetail } from './services/detail'
import { summarizeEpisode, summarizeEpisodeVisual } from './services/ai'
import { browseCategory, clearCategoryCache, listCategories } from './services/category'
import { clearHomeCache, listHomeSections } from './services/home'
import { clearLiveCache, loadLive } from './services/live'
import { clearHealth, getHealth, probeLines } from './services/liveHealth'
import { probeMedia } from './services/mediaProbe'
import { headersFor, resolveRoomUrl } from './services/streamResolve'
import {
  clearFavorites,
  clearHistory,
  getLibrary,
  recordHistory,
  removeFavorite,
  removeHistoryGroup,
  toggleFavorite
} from './services/library'
import { ensureReachableProxy } from './services/proxy'
import { detectPlayers, openInPlayer } from './services/player'
import {
  addParse,
  listParses,
  removeParse,
  resetParseStats,
  resolvePlayUrl,
  testParse
} from './services/parse'
import type { ResolveOptions } from './services/parse'
import { cancelSearch, searchAll } from './services/search'
import { DEFAULT_SETTINGS, getSettings, saveSettings } from './services/settings'
import { getSites, setSiteEnabled, setSitesEnabled, testSite } from './services/sites'
import { addPreset, ensureBundledSources, listPresets, refreshBundledPreset } from './services/presets'
import {
  addSource,
  hydrate,
  listSources,
  removeSource,
  syncAll,
  syncSource,
  updateSource
} from './services/sources'
import { flushStore } from './services/store'
import { registerCastIpc } from './services/cast'
import {
  autoRegisterVideoAssociations,
  focusMainWindow,
  initExternalVideos,
  queueExternalArgs,
  queueExternalPaths,
  registerExternalIpc
} from './services/external'

// ── 数据目录：跟着程序走，不写 C 盘用户目录 ────────────────────────────────
// 开发时是项目根下的 data/；打包后是 exe 同级的 data/（免安装便携形态）。
// 必须在 app ready 之前调用，否则 Chromium 已经把缓存写进默认的 userData 了。
const DATA_DIR = join(app.isPackaged ? dirname(app.getPath('exe')) : app.getAppPath(), 'data')

/** 把老版本留在默认 userData 里的 store 文件搬过来，避免升级后配置丢失 */
function migrateLegacyData(legacy: string): void {
  if (legacy === DATA_DIR) return
  for (const name of ['settings', 'sources', 'sites']) {
    const from = join(legacy, `${name}.json`)
    const to = join(DATA_DIR, `${name}.json`)
    if (existsSync(to) || !existsSync(from)) continue
    try {
      copyFileSync(from, to)
    } catch {
      // 搬不动就算了，用默认值重建
    }
  }
}

function redirectUserData(): void {
  const legacy = app.getPath('userData')
  try {
    mkdirSync(DATA_DIR, { recursive: true })
    app.setPath('userData', DATA_DIR)
    // 缓存单独放一层，让 data/ 根目录只剩我们自己的几个 json
    app.setPath('sessionData', join(DATA_DIR, 'session'))
  } catch (err) {
    // 建不出来（比如装到了只读位置）就退回默认目录，至少保证程序能启动
    console.error('[data] 无法切到便携数据目录，继续用默认目录：', err)
    return
  }
  migrateLegacyData(legacy)
}

redirectUserData()

// 菲林放映室：强制深色窗口主题，让 Windows 11 给无边框窗口画的 DWM 外描边也用深色，消除页面顶部那条白边
try {
  nativeTheme.themeSource = 'dark'
} catch {
  /* ignore */
}

let mainWindow: BrowserWindow | null = null

async function createWindow(): Promise<void> {
  const saved = (await getSettings()).window
  mainWindow = new BrowserWindow({
    title: '菲林放映室',
    icon: join(process.resourcesPath, 'icon.ico'),
    width: saved.width || DEFAULT_SETTINGS.window.width,
    height: saved.height || DEFAULT_SETTINGS.window.height,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    // 菲林放映室：无边框窗口 + 深紫黑底色，避免启动瞬间的白屏闪烁
    frame: false,
    thickFrame: false,
    backgroundColor: '#14101b',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      // 必须关掉：渲染进程的页面源是 file://，而海报图与 m3u8 分片大多来自
      // 第三方 http(s) 站点，hls.js 用 XHR 拉分片时会被同源策略拦下。
      webSecurity: false
    }
  })

  mainWindow.on('ready-to-show', () => mainWindow?.show())
  mainWindow.on('maximize', () => mainWindow?.webContents.send(IPC.windowMaximized, true))
  mainWindow.on('unmaximize', () => mainWindow?.webContents.send(IPC.windowMaximized, false))

  // 窗口尺寸记忆：拖动时防抖 400ms 再落盘，避免频繁写文件
  let resizeTimer: NodeJS.Timeout | null = null
  mainWindow.on('resize', () => {
    if (resizeTimer) clearTimeout(resizeTimer)
    resizeTimer = setTimeout(() => {
      if (!mainWindow || mainWindow.isMaximized() || mainWindow.isMinimized()) return
      const [width, height] = mainWindow.getSize()
      void saveSettings({ window: { width, height } })
    }, 400)
  })

  // 外部链接一律交给系统浏览器，不在应用内开新窗口
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) {
    void mainWindow.loadURL(devUrl)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function registerIpc(): void {
  ipcMain.handle(IPC.appInfo, (): AppInfo => {
    return {
      version: app.getVersion(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      platform: `${process.platform} ${process.arch}`,
      userData: app.getPath('userData')
    }
  })

  ipcMain.handle(IPC.openExternal, async (_e, url: string) => {
    if (!/^https?:\/\//i.test(url)) throw new Error('仅支持打开 http/https 链接')
    await shell.openExternal(url)
  })

  // 多屏观赛要的是「窗口整体全屏」，页面内铺满只会把标题栏留在上面
  ipcMain.handle(IPC.windowFullscreen, (_e, flag: boolean): boolean => {
    mainWindow?.setFullScreen(Boolean(flag))
    return mainWindow?.isFullScreen() ?? false
  })

  ipcMain.on(IPC.windowMinimize, () => mainWindow?.minimize())
  ipcMain.on(IPC.windowClose, () => mainWindow?.close())
  ipcMain.handle(IPC.windowToggleMaximize, (): boolean => {
    if (!mainWindow) return false
    if (mainWindow.isMaximized()) mainWindow.unmaximize()
    else mainWindow.maximize()
    return mainWindow.isMaximized()
  })
  ipcMain.handle(IPC.windowIsMaximized, (): boolean => mainWindow?.isMaximized() ?? false)

  // 无边框且不保留原生 thickFrame（消除顶部白色描边）后，由主进程按光标位置手动改窗口大小
  let resizeState: { timer: NodeJS.Timeout } | null = null
  const stopCustomResize = (): void => {
    if (!resizeState) return
    clearInterval(resizeState.timer)
    resizeState = null
  }
  ipcMain.on(IPC.windowResizeBegin, (_e, edge: string) => {
    stopCustomResize()
    if (!mainWindow || mainWindow.isMaximized() || mainWindow.isFullScreen()) return
    const dir = String(edge || '')
    if (!/^[nsew]{1,2}$/.test(dir)) return
    const start = mainWindow.getBounds()
    const cursor0 = screen.getCursorScreenPoint()
    const timer = setInterval(() => {
      if (!mainWindow || !resizeState) return
      const p = screen.getCursorScreenPoint()
      const dx = p.x - cursor0.x
      const dy = p.y - cursor0.y
      let { x, y, width, height } = start
      const MIN_W = 1100
      const MIN_H = 700
      if (dir.includes('e')) width = Math.max(MIN_W, start.width + dx)
      if (dir.includes('s')) height = Math.max(MIN_H, start.height + dy)
      if (dir.includes('w')) {
        const nw = Math.max(MIN_W, start.width - dx)
        x = start.x + (start.width - nw)
        width = nw
      }
      if (dir.includes('n')) {
        const nh = Math.max(MIN_H, start.height - dy)
        y = start.y + (start.height - nh)
        height = nh
      }
      mainWindow.setBounds({ x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) })
    }, 16)
    resizeState = { timer }
  })
  ipcMain.on(IPC.windowResizeEnd, () => {
    if (!resizeState) return
    stopCustomResize()
    if (mainWindow && !mainWindow.isMaximized()) {
      const [width, height] = mainWindow.getSize()
      void saveSettings({ window: { width, height } })
    }
  })

  ipcMain.handle(IPC.settingsGet, () => getSettings())
  ipcMain.handle(IPC.settingsSet, (_e, patch) => saveSettings(patch))

  // 配置源一变，直播频道缓存和分类树缓存就作废：否则换完订阅再进「电视直播」
  // 或「分类浏览」还会看到上一个源的分组 / 分类。
  // 放在这里而不是 sources.ts 里，是因为 live.ts / category.ts 都依赖 sources.ts，反向 import 会成环。
  ipcMain.handle(IPC.sourcesList, () => listSources())
  ipcMain.handle(IPC.sourcesAdd, async (_e, input) => {
    const result = await addSource(input)
    clearLiveCache()
    clearCategoryCache()
    clearHomeCache()
    return result
  })
  ipcMain.handle(IPC.sourcesUpdate, async (_e, id: string, patch) => {
    const result = await updateSource(id, patch)
    clearLiveCache()
    clearCategoryCache()
    clearHomeCache()
    return result
  })
  ipcMain.handle(IPC.sourcesRemove, async (_e, id: string) => {
    await removeSource(id)
    clearLiveCache()
    clearCategoryCache()
    clearHomeCache()
  })
  ipcMain.handle(IPC.sourcesSync, async (_e, id: string) => {
    const result = await syncSource(id)
    clearLiveCache()
    clearCategoryCache()
    clearHomeCache()
    return result
  })
  ipcMain.handle(IPC.sourcesSyncAll, async () => {
    const result = await syncAll()
    clearLiveCache()
    clearCategoryCache()
    clearHomeCache()
    return result
  })
  ipcMain.handle(IPC.sourcesPickFile, async (): Promise<string | null> => {
    if (!mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择配置文件',
      filters: [{ name: 'JSON 配置', extensions: ['json'] }],
      properties: ['openFile']
    })
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })
  ipcMain.handle(IPC.sourcesPresets, () => listPresets())
  ipcMain.handle(IPC.sourcesAddPreset, (_e, id: string) => addPreset(id))

  ipcMain.handle(IPC.sitesList, () => getSites())
  ipcMain.handle(IPC.sitesSetEnabled, (_e, key: string, enabled: boolean) =>
    setSiteEnabled(key, enabled)
  )
  ipcMain.handle(IPC.sitesSetAllEnabled, (_e, keys: string[], enabled: boolean) =>
    setSitesEnabled(keys, enabled)
  )
  ipcMain.handle(IPC.sitesTest, (_e, key: string) => testSite(key))

  ipcMain.handle(
    IPC.searchRun,
    async (_e, wd: string, options?: SearchOptions): Promise<SearchResponse> => {
      return searchAll(wd, options ?? {}, (result, done, total) => {
        // 边搜边推：界面可以先把已完成的站点铺出来，不必等最慢的那个
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(IPC.searchProgress, { wd, done, total, result })
        }
      })
    }
  )
  ipcMain.handle(IPC.searchCancel, () => {
    cancelSearch()
  })

  ipcMain.handle(IPC.detailGet, (_e, siteKey: string, vodId: string) =>
    getVodDetail(siteKey, vodId)
  )

  ipcMain.handle(IPC.categoryList, () => listCategories())
  ipcMain.handle(IPC.categoryBrowse, (_e, bucket: string, sub: string, page: number, filter?: CategoryFilter) =>
    browseCategory(bucket, sub, page, filter)
  )

  ipcMain.handle(IPC.liveLoad, (_e, force?: boolean) => loadLive(Boolean(force)))
  ipcMain.handle(IPC.liveResolve, (_e, url: string) => resolveRoomUrl(url))
  ipcMain.handle(IPC.liveHealth, () => getHealth())
  ipcMain.handle(IPC.liveProbe, (_e, urls: string[], options?: { timeout?: number; force?: boolean }) =>
    probeLines(Array.isArray(urls) ? urls : [], options ?? {})
  )
  ipcMain.handle(IPC.liveClearHealth, () => clearHealth())
  ipcMain.handle(
    IPC.mediaProbe,
    (_e, urls: string[], options?: { timeout?: number; maxBytes?: number }) =>
      probeMedia(Array.isArray(urls) ? urls : [], options ?? {})
  )

  ipcMain.handle(IPC.libraryGet, () => getLibrary())
  ipcMain.handle(IPC.libraryToggleFavorite, (_e, input: Omit<FavoriteItem, 'addedAt'>) =>
    toggleFavorite(input)
  )
  ipcMain.handle(IPC.libraryRemoveFavorite, (_e, key: string) => removeFavorite(key))
  ipcMain.handle(IPC.libraryClearFavorites, () => clearFavorites())
  ipcMain.handle(IPC.libraryRecord, (_e, input: Omit<HistoryItem, 'updatedAt'>) =>
    recordHistory(input)
  )
  ipcMain.handle(IPC.libraryRemoveHistory, (_e, key: string) => removeHistoryGroup(key))
  ipcMain.handle(IPC.libraryClearHistory, () => clearHistory())

  ipcMain.handle(IPC.playerDetect, () => detectPlayers())
  ipcMain.handle(IPC.playerOpen, (_e, url: string, title: string) => openInPlayer(url, title))

  ipcMain.handle(IPC.parseList, () => listParses())
  ipcMain.handle(
    IPC.parseResolve,
    (_e, url: string, options: ResolveOptions) => resolvePlayUrl(url, options)
  )
  ipcMain.handle(IPC.parseTest, (_e, url: string, target?: string) => testParse(url, target))
  ipcMain.handle(
    IPC.parseAdd,
    (_e, input: { name?: string; type?: number; url: string; flags?: string[] }) => addParse(input)
  )
  ipcMain.handle(IPC.parseRemove, (_e, url: string) => removeParse(url))
  ipcMain.handle(IPC.parseResetStats, () => resetParseStats())

  ipcMain.handle(IPC.homeSections, (_e, force?: boolean) => listHomeSections(force === true))

  ipcMain.handle(IPC.aiSummary, (_e, input: AiSummaryInput) => summarizeEpisode(input))
  ipcMain.handle(IPC.aiSummaryVisual, (_e, input: AiSummaryInput, frames: AiFrame[]) =>
    summarizeEpisodeVisual(input, frames)
  )
}

function bootstrap(): void {
  initExternalVideos(() => mainWindow)

  // 打开方式 / 双击视频时系统会再起一个进程：把文件与焦点转交给已在运行的实例
  app.on('second-instance', (_event, argv, workingDirectory) => {
    // 先把文件入队再聚焦窗口：渲染进程收到 focus 时会主动来取一次，两条路径都能拿到
    queueExternalArgs(argv, workingDirectory || process.cwd())
    focusMainWindow()
  })

  // macOS 通过 Finder「打开方式」传文件
  app.on('open-file', (event, filePath) => {
    event.preventDefault()
    queueExternalPaths([filePath])
    focusMainWindow()
  })

  void app.whenReady().then(async () => {
    app.setAppUserModelId('com.feilin.picturehouse')

    // 必须在建窗口之前跑完：系统代理指向一个没在监听的端口时（代理软件退出了、
    // Windows 的代理开关还留着），Chromium 的每个请求都会 ERR_PROXY_CONNECTION_FAILED，
    // 海报和视频全黑，而主进程的 Node fetch 不读系统代理所以看起来一切正常。
    await ensureReachableProxy()

    // 房间号频道（huya:// / douyin://）换出来的 m3u8 带防盗链，
    // 而 hls.js 没法自己设 Referer（forbidden header，会被静默忽略），只能在会话层补。
    session.defaultSession.webRequest.onBeforeSendHeaders(
      { urls: ['*://*/*'] },
      (details, callback) => {
        const extra = headersFor(details.url)
        if (extra) Object.assign(details.requestHeaders, extra)
        callback({ requestHeaders: details.requestHeaders })
      }
    )

    registerIpc()
    registerExternalIpc()
    registerCastIpc()
    await refreshBundledPreset()
    clearHomeCache()
    await hydrate()
    // 装完即用：一个配置源都没有时（全新安装）自动装好内置订阅并同步一次，
    // 用户打开就能搜、能看直播，不必先自己去找订阅地址。
    await ensureBundledSources()
    await createWindow()
    // 首次启动 / 双击 / 打开方式带进来的视频文件：先入队，渲染进程就绪后取走播放
    queueExternalArgs(process.argv)
    // 把当前 exe 登记到「打开方式」和系统「默认应用」列表（HKCU）
    void autoRegisterVideoAssociations()

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) void createWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('before-quit', () => {
    void flushStore()
  })
}

// 单实例锁：userData 已经重定向到便携 data/，同一份程序只会有一个实例
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  bootstrap()
}