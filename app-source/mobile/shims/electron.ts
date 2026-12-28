/**
 * 移动端 `electron` 模块替身。
 * services 里只有 store.ts / presets.ts 用到 `app.getPath('userData')`，
 * 这里返回一个虚拟根路径，由 fs shim 落到 localStorage。
 */
export const app = {
  getPath(_name: string): string {
    return '/__data'
  },
  isPackaged: true,
  getAppPath(): string {
    return '/__app'
  },
  getVersion(): string {
    return '__MOBILE_VERSION__'
  }
}

export default { app }
