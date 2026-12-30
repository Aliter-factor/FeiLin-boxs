// Windows 视频文件关联 & 「默认应用」登记（仅写 HKCU，不需要管理员权限）
// - Applications\<exe>.exe：让应用出现在右键「打开方式」列表里，并声明 SupportedTypes
// - FeiLin.Video ProgID：shell\open\command / 图标
// - HKCU\Software\FeiLin\Capabilities + RegisteredApplications：让应用出现在 Windows
//   「设置 → 默认应用」的可选列表里（按应用 / 按文件类型）
// Windows 10/11 禁止程序静默改写 UserChoice，所以这里只负责「让系统认识并能被选为默认」，
// 真正的默认选择交给用户在系统设置或「打开方式 → 始终使用」里完成。
import { spawn, execFile } from 'node:child_process'
import { basename } from 'node:path'
import type { VideoAssocStatus } from '@shared/types'

/** 内置 Chromium 解码器原生可播的视频格式：登记为文件关联 */
export const ASSOCIATED_VIDEO_EXTENSIONS = ['mp4', 'm4v', 'mov', 'webm', 'ogv'] as const
/** 可以接住并尝试打开的视频格式（拖入 / 命令行）：不支持的容器会给出友好提示 */
export const VIDEO_EXTENSIONS = [
  'mp4', 'm4v', 'mov', 'webm', 'ogv',
  'mkv', 'avi', 'wmv', 'flv', 'ts', 'm2ts', 'mts', 'mpg', 'mpeg', '3gp', 'rmvb', 'rm', 'vob', 'asf', 'f4v'
] as const

export const PROG_ID = 'FeiLin.Video'
const REG_APP_VALUE = 'FeiLin'
const CAPABILITIES_KEY = 'Software\\FeiLin\\Capabilities'

interface RegResult {
  ok: boolean
  out: string
}

function runReg(args: string[]): Promise<RegResult> {
  return new Promise((resolve) => {
    execFile(
      'reg.exe',
      args,
      { windowsHide: true, encoding: 'buffer', timeout: 8000, maxBuffer: 1024 * 1024 },
      (err, stdout, stderr) => {
        const outBuf = Buffer.isBuffer(stdout) ? stdout : Buffer.from(String(stdout || ''))
        const errBuf = Buffer.isBuffer(stderr) ? stderr : Buffer.from(String(stderr || ''))
        resolve({ ok: !err, out: Buffer.concat([outBuf, errBuf]).toString('latin1') })
      }
    )
  })
}

function regAdd(key: string, valueName: string | null, data: string, type = 'REG_SZ'): Promise<boolean> {
  const args = ['add', key]
  if (valueName) args.push('/v', valueName)
  else args.push('/ve')
  args.push('/t', type, '/d', data, '/f')
  return runReg(args).then((r) => r.ok)
}

async function runPool(tasks: Array<() => Promise<boolean>>, concurrency = 6): Promise<number> {
  let cursor = 0
  let okCount = 0
  const worker = async (): Promise<void> => {
    for (;;) {
      const i = cursor++
      if (i >= tasks.length) return
      try {
        if ((await tasks[i]()) === true) okCount += 1
      } catch {
        /* 单条失败不影响其余键 */
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, () => worker()))
  return okCount
}

/** 通知资源管理器文件关联发生变化（best-effort，失败不影响注册结果） */
function notifyShellAssocChanged(): void {
  try {
    const ps =
      "$code='using System; using System.Runtime.InteropServices; public static class FeiLinShell { [DllImport(\"shell32.dll\")] public static extern void SHChangeNotify(int wEventId, uint uFlags, IntPtr dwItem1, IntPtr dwItem2); }'; " +
      "Add-Type -TypeDefinition $code; [FeiLinShell]::SHChangeNotify(0x08000000, 0, [IntPtr]::Zero, [IntPtr]::Zero)"
    const args = [
      '-NoProfile',
      '-NonInteractive',
      '-WindowStyle',
      'Hidden',
      '-EncodedCommand',
      Buffer.from(ps, 'utf16le').toString('base64')
    ]
    const child = spawn('powershell.exe', args, { windowsHide: true, stdio: 'ignore' })
    child.on('error', () => {})
    child.unref()
  } catch {
    /* ignore */
  }
}

/** 把当前运行的 exe 登记为 Windows 可识别的视频播放器（HKCU），返回最新状态 */
export async function registerWindowsVideoAssociations(): Promise<VideoAssocStatus> {
  if (process.platform !== 'win32') return getVideoAssocStatus()

  const exe = process.execPath
  const exeName = basename(exe)
  const command = `"${exe}" "%1"`
  const icon = `"${exe}",0`
  const appKey = `HKCU\\Software\\Classes\\Applications\\${exeName}`
  const progKey = `HKCU\\Software\\Classes\\${PROG_ID}`
  const capKey = `HKCU\\${CAPABILITIES_KEY}`

  const tasks: Array<() => Promise<boolean>> = []

  // 1) ProgID：命令行、图标、类型名称
  tasks.push(() => regAdd(progKey, null, '菲林放映室 视频'))
  tasks.push(() => regAdd(progKey, 'FriendlyTypeName', '菲林放映室 视频'))
  tasks.push(() => regAdd(`${progKey}\\DefaultIcon`, null, icon))
  tasks.push(() => regAdd(`${progKey}\\shell\\open\\command`, null, command))

  // 2) Applications\<exe>：右键「打开方式」与 SupportedTypes
  tasks.push(() => regAdd(appKey, null, '菲林放映室'))
  tasks.push(() => regAdd(appKey, 'FriendlyAppName', '菲林放映室'))
  tasks.push(() => regAdd(appKey, 'ApplicationCompany', 'FeiLin'))
  tasks.push(() => regAdd(`${appKey}\\DefaultIcon`, null, icon))
  tasks.push(() => regAdd(`${appKey}\\shell\\open\\command`, null, command))

  // 3) Capabilities：Windows 设置 → 默认应用 里可见
  tasks.push(() => regAdd(capKey, null, '菲林放映室'))
  tasks.push(() => regAdd(capKey, 'ApplicationName', '菲林放映室'))
  tasks.push(() => regAdd(capKey, 'ApplicationDescription', '菲林放映室 · 本地与网络影视播放器'))
  tasks.push(() => regAdd(capKey, 'ApplicationIcon', icon))
  tasks.push(() => regAdd('HKCU\\Software\\RegisteredApplications', REG_APP_VALUE, CAPABILITIES_KEY))

  for (const ext of ASSOCIATED_VIDEO_EXTENSIONS) {
    tasks.push(() => regAdd(`${capKey}\\FileAssociations`, `.${ext}`, PROG_ID))
    tasks.push(() => regAdd(`HKCU\\Software\\Classes\\.${ext}\\OpenWithProgids`, PROG_ID, '', 'REG_SZ'))
    tasks.push(() => regAdd(`${appKey}\\SupportedTypes`, `.${ext}`, '', 'REG_SZ'))
  }

  await runPool(tasks)
  notifyShellAssocChanged()
  return getVideoAssocStatus()
}

/** 读取当前文件关联 / 默认应用登记状态（只读查询） */
export async function getVideoAssocStatus(): Promise<VideoAssocStatus> {
  const exe = process.execPath
  const exeName = basename(exe)
  const base: VideoAssocStatus = {
    supported: process.platform === 'win32',
    registered: false,
    defaultExts: [],
    exts: [...ASSOCIATED_VIDEO_EXTENSIONS],
    exe,
    exeName,
    progId: PROG_ID
  }
  if (process.platform !== 'win32') return base

  const appCmdKey = `HKCU\\Software\\Classes\\Applications\\${exeName}\\shell\\open\\command`
  const [appCmd, regApp, ...choices] = await Promise.all([
    runReg(['query', appCmdKey, '/ve']),
    runReg(['query', 'HKCU\\Software\\RegisteredApplications', '/v', REG_APP_VALUE]),
    ...ASSOCIATED_VIDEO_EXTENSIONS.map((ext) =>
      runReg([
        'query',
        `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\.${ext}\\UserChoice`,
        '/v',
        'ProgId'
      ])
    )
  ])
  base.registered = appCmd.ok && regApp.ok
  base.defaultExts = ASSOCIATED_VIDEO_EXTENSIONS.filter((_ext, i) => {
    const r = choices[i]
    return Boolean(r && r.ok && r.out.toLowerCase().includes(PROG_ID.toLowerCase()))
  })
  return base
}