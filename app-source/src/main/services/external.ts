// 外部视频接入：命令行（双击 / 打开方式 / 拖到 exe 上）、第二实例转发、系统选择框、窗口拖拽、默认播放器登记
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { statSync } from 'node:fs'
import { basename, extname, isAbsolute, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { IPC } from '@shared/ipc'
import type { ExternalVideo } from '@shared/types'
import {
  VIDEO_EXTENSIONS,
  getVideoAssocStatus,
  registerWindowsVideoAssociations
} from './videoAssoc'

const VIDEO_EXT_SET = new Set<string>(VIDEO_EXTENSIONS.map((e) => e.toLowerCase()))

let windowGetter: () => BrowserWindow | null = () => null
let rendererReady = false
const pending: ExternalVideo[] = []

/** 由主进程在创建窗口前调用，注入主窗口访问器并监听渲染进程重新加载 */
export function initExternalVideos(getter: () => BrowserWindow | null): void {
  windowGetter = getter
  app.on('web-contents-created', (_event, contents) => {
    // 只有整页重新加载（did-navigate）才需要重新等待渲染进程挂好监听；
    // 应用内 hash 路由切换（did-navigate-in-page）不会重建页面，监听仍然有效
    contents.on('did-navigate', () => {
      rendererReady = false
    })
    contents.on('destroyed', () => {
      rendererReady = false
      stopRetry()
    })
  })
}

let retryTimer: NodeJS.Timeout | null = null
let retryLeft = 0
const RETRY_INTERVAL = 350
const RETRY_MAX = 40

function stopRetry(): void {
  if (retryTimer) {
    clearInterval(retryTimer)
    retryTimer = null
  }
  retryLeft = 0
}

function ensureRetry(): void {
  if (retryTimer) return
  retryLeft = RETRY_MAX
  retryTimer = setInterval(() => {
    retryLeft -= 1
    flushPending()
    if (retryLeft <= 0) stopRetry()
  }, RETRY_INTERVAL)
}

/** 把任意路径列表规范成可播放的视频信息（只保留存在且扩展名受支持的本机文件） */
export function describeVideoPaths(inputPaths: string[], cwd = process.cwd()): ExternalVideo[] {
  const out: ExternalVideo[] = []
  const seen = new Set<string>()
  for (const raw of inputPaths || []) {
    if (typeof raw !== 'string') continue
    let p = raw.trim()
    if (!p) continue
    if ((p.startsWith('"') && p.endsWith('"')) || (p.startsWith("'") && p.endsWith("'"))) {
      p = p.slice(1, -1)
    }
    if (/^file:\/\//i.test(p)) {
      try {
        p = fileURLToPath(p)
      } catch {
        continue
      }
    }
    if (!isAbsolute(p)) p = resolve(cwd, p)
    const ext = extname(p).replace(/^\./, '').toLowerCase()
    if (!VIDEO_EXT_SET.has(ext)) continue
    const key = process.platform === 'win32' ? p.toLowerCase() : p
    if (seen.has(key)) continue
    try {
      const st = statSync(p)
      if (!st.isFile()) continue
      seen.add(key)
      out.push({ path: p, name: basename(p), url: pathToFileURL(p).href, ext, size: st.size })
    } catch {
      // 文件不存在或没有权限：跳过
    }
  }
  return out
}

/** 从 process.argv 里提取要打开的视频文件路径（跳过开关、electron 入口等参数） */
export function extractVideoPathsFromArgv(argv: string[], cwd = process.cwd()): string[] {
  if (!Array.isArray(argv)) return []
  const appPath = app.getAppPath()
  const args = argv
    .slice(1)
    .filter((a): a is string => typeof a === 'string' && a.length > 0 && !a.startsWith('-'))
    .filter((a) => a !== '.' && a !== appPath && !/app\.asar$/i.test(a))
  return describeVideoPaths(args, cwd).map((v) => v.path)
}

function pushExternalVideos(list: ExternalVideo[]): void {
  if (!list.length) return
  pending.push(...list)
  flushPending()
}

function flushPending(): void {
  if (!pending.length) return
  if (!rendererReady) {
    ensureRetry()
    return
  }
  const win = windowGetter()
  if (!win || win.isDestroyed() || win.webContents.isLoading()) {
    ensureRetry()
    return
  }
  stopRetry()
  const batch = pending.splice(0, pending.length)
  win.webContents.send(IPC.externalOpen, batch)
}

/** 第二实例 / 命令行带文件启动：入队并通知已就绪的渲染进程 */
export function queueExternalArgs(argv: string[], cwd = process.cwd()): boolean {
  const list = describeVideoPaths(extractVideoPathsFromArgv(argv, cwd), cwd)
  if (!list.length) return false
  pushExternalVideos(list)
  return true
}

/** macOS open-file 等直接给路径的场景 */
export function queueExternalPaths(paths: string[]): boolean {
  const list = describeVideoPaths(paths)
  if (!list.length) return false
  pushExternalVideos(list)
  return true
}

/** 把主窗口带到前台（被第二实例唤起时用） */
export function focusMainWindow(): void {
  const win = windowGetter()
  if (!win || win.isDestroyed()) return
  if (win.isMinimized()) win.restore()
  if (!win.isVisible()) win.show()
  win.focus()
}

export function registerExternalIpc(): void {
  // 渲染进程挂好监听后调用：取走启动时排队的文件，并标记 ready 接收后续推送
  ipcMain.handle(IPC.externalTake, () => {
    rendererReady = true
    const items = pending.splice(0, pending.length)
    if (!items.length) stopRetry()
    return items
  })

  ipcMain.handle(IPC.externalPick, async (): Promise<ExternalVideo[]> => {
    const win = windowGetter()
    const options: Electron.OpenDialogOptions = {
      title: '打开本地视频',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '视频文件', extensions: [...VIDEO_EXTENSIONS] },
        { name: '所有文件', extensions: ['*'] }
      ]
    }
    try {
      const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
      if (result.canceled) return []
      return describeVideoPaths(result.filePaths)
    } catch (err) {
      console.error('[external] 选择本地视频失败：', err)
      return []
    }
  })

  ipcMain.handle(IPC.externalDescribe, (_e, paths: string[]) =>
    describeVideoPaths(Array.isArray(paths) ? paths : [])
  )

  ipcMain.handle(IPC.externalStatus, () => getVideoAssocStatus())

  ipcMain.handle(IPC.externalApplyDefault, async () => {
    const status = await registerWindowsVideoAssociations()
    console.log(
      `[external] 已登记视频文件关联：${status.exeName}，已注册=${status.registered}，默认格式=${status.defaultExts.join(',') || '无'}`
    )
    return status
  })

  ipcMain.handle(IPC.externalOpenDefaultSettings, async () => {
    if (process.platform !== 'win32') return
    try {
      await shell.openExternal('ms-settings:defaultapps?registeredAppUser=FeiLin')
    } catch {
      try {
        await shell.openExternal('ms-settings:defaultapps')
      } catch {
        /* ignore */
      }
    }
  })
}

/** 桌面端启动时自动把当前 exe 登记到系统（便携版挪目录后每次启动会自愈路径） */
export async function autoRegisterVideoAssociations(): Promise<void> {
  if (process.platform !== 'win32' || !app.isPackaged) return
  try {
    const status = await registerWindowsVideoAssociations()
    console.log(
      `[external] 启动自检：${status.exeName} ${status.registered ? '已登记' : '未登记'}，默认=${status.defaultExts.join(',') || '无'}`
    )
  } catch (err) {
    console.error('[external] 自动登记视频文件关联失败：', err)
  }
}