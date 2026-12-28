/**
 * 移动端 `node:fs` 替身：用 localStorage 模拟一块以 `/__data` 为根的虚拟文件系统。
 * 只实现 services 实际用到的那一小撮 API。
 *
 * 已知限制：localStorage 单键约 5MB、总配额约 10MB。本项目落盘的只有
 * settings/sources/sites/parse/favorites/history/library 几个 JSON，足够用。
 */

const PREFIX = 'tvboxfs:'

function readRaw(path: string): string | null {
  try {
    return localStorage.getItem(PREFIX + path)
  } catch {
    return null
  }
}

function writeRaw(path: string, text: string): void {
  try {
    localStorage.setItem(PREFIX + path, text)
  } catch (err) {
    console.error('[fs-shim] 写入失败（配额不足？）', path, err)
    throw err
  }
}

export async function readFile(path: string, _enc?: string): Promise<string> {
  const text = readRaw(path)
  if (text === null) {
    const e = new Error(`ENOENT: no such file or directory, open '${path}'`) as Error & { code: string }
    e.code = 'ENOENT'
    throw e
  }
  return text
}

export async function writeFile(path: string, data: string): Promise<void> {
  writeRaw(path, typeof data === 'string' ? data : String(data))
}

export async function mkdir(_path: unknown, _opts?: unknown): Promise<void> {
  /* 虚拟 FS 没有目录概念 */
}

export async function rename(from: string, to: string): Promise<void> {
  const text = readRaw(from)
  if (text === null) return
  writeRaw(to, text)
  try {
    localStorage.removeItem(PREFIX + from)
  } catch {
    /* ignore */
  }
}

export async function unlink(path: string): Promise<void> {
  try {
    localStorage.removeItem(PREFIX + path)
  } catch {
    /* ignore */
  }
}

export function existsSync(path: string): boolean {
  return readRaw(path) !== null
}

export function mkdirSync(_path: unknown, _opts?: unknown): void {
  /* 虚拟 FS 没有目录概念 */
}

export function writeFileSync(path: string, data: string): void {
  writeRaw(path, typeof data === 'string' ? data : String(data))
}

export function readFileSync(path: string, _enc?: string): string {
  const text = readRaw(path)
  if (text === null) {
    const e = new Error(`ENOENT: no such file or directory, open '${path}'`) as Error & { code: string }
    e.code = 'ENOENT'
    throw e
  }
  return text
}

export function copyFileSync(from: string, to: string): void {
  const text = readRaw(from)
  if (text !== null) writeRaw(to, text)
}

export const promises = { readFile, writeFile, mkdir, rename, unlink }
export default { promises, readFile, readFileSync, writeFile, mkdir, rename, unlink, existsSync, mkdirSync, writeFileSync, copyFileSync }
