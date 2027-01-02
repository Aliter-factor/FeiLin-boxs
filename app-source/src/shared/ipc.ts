/** IPC 通道名常量，主进程与渲染进程共用，避免字符串写错 */
export const IPC = {
  appInfo: 'app:info',
  openExternal: 'app:open-external',
  /** 窗口整体全屏（不是页面内铺满）：多屏观赛全屏用 */
  windowFullscreen: 'window:fullscreen',
  windowMinimize: 'window:minimize',
  windowToggleMaximize: 'window:toggle-maximize',
  windowClose: 'window:close',
  windowIsMaximized: 'window:is-maximized',
  /** 主进程 → 渲染进程：窗口最大化状态变化 */
  windowMaximized: 'window:maximized',
  windowResizeBegin: 'window:resize-begin',
  windowResizeEnd: 'window:resize-end',

  /** 外部视频：渲染进程就绪后取走待打开的文件（同时标记渲染进程已就绪） */
  externalTake: 'external:take',
  /** 主进程 → 渲染进程：系统/第二实例/选择文件要播放的视频 */
  externalOpen: 'external:open',
  /** 弹系统文件选择框挑本地视频 */
  externalPick: 'external:pick',
  /** 把本地路径规范成可播放的视频信息（拖拽用） */
  externalDescribe: 'external:describe',
  /** 查询 Windows 文件关联 / 默认应用登记状态 */
  externalStatus: 'external:status',
  /** 重新写入当前 exe 的 HKCU 视频文件关联与 Capabilities 登记 */
  externalApplyDefault: 'external:apply-default',
  /** 打开 Windows「默认应用」设置页 */
  externalOpenDefaultSettings: 'external:open-default-settings',

  settingsGet: 'settings:get',
  settingsSet: 'settings:set',

  sourcesList: 'sources:list',
  sourcesAdd: 'sources:add',
  sourcesUpdate: 'sources:update',
  sourcesRemove: 'sources:remove',
  sourcesSync: 'sources:sync',
  sourcesSyncAll: 'sources:sync-all',
  sourcesPickFile: 'sources:pick-file',
  sourcesPresets: 'sources:presets',
  sourcesAddPreset: 'sources:add-preset',

  sitesList: 'sites:list',
  sitesSetEnabled: 'sites:set-enabled',
  sitesSetAllEnabled: 'sites:set-all-enabled',
  sitesTest: 'sites:test',

  searchRun: 'search:run',
  searchCancel: 'search:cancel',
  /** 主进程 → 渲染进程：每完成一个站点推一次 */
  searchProgress: 'search:progress',

  detailGet: 'detail:get',

  categoryList: 'category:list',
  categoryBrowse: 'category:browse',

  liveLoad: 'live:load',
  liveResolve: 'live:resolve',
  /** 读线路体检缓存 */
  liveHealth: 'live:health',
  /** 体检一批线路（点开频道时懒体检 / 切分组时预热） */
  liveProbe: 'live:probe',
  liveClearHealth: 'live:clear-health',

  /** 探测点播线路地址的响应速度/可用性（用于优先选最流畅片源） */
  mediaProbe: 'media:probe',

  libraryGet: 'library:get',
  libraryToggleFavorite: 'library:toggle-favorite',
  libraryRemoveFavorite: 'library:remove-favorite',
  libraryClearFavorites: 'library:clear-favorites',
  libraryRecord: 'library:record',
  libraryRemoveHistory: 'library:remove-history-group',
  libraryClearHistory: 'library:clear-history',

  playerDetect: 'player:detect',
  playerOpen: 'player:open',

  parseList: 'parse:list',
  parseResolve: 'parse:resolve',
  parseTest: 'parse:test',
  parseAdd: 'parse:add',
  parseRemove: 'parse:remove',
  parseResetStats: 'parse:reset-stats',

  /** 首页内容位。force=true 时忽略缓存重新拉一遍 */
  homeSections: 'home:sections',

  aiSummary: 'ai:summary',
  /** 带上从播放器里抽出来的画面，让模型真的看一遍 */
  aiSummaryVisual: 'ai:summary-visual'
} as const

export type IpcChannel = (typeof IPC)[keyof typeof IPC]
