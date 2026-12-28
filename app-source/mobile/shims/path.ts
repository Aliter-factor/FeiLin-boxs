/** 移动端 `node:path` 替身：只需要 posix 语义的少数几个函数 */

function normalize(p: string): string {
  const parts = p.split('/')
  const out: string[] = []
  for (const part of parts) {
    if (!part || part === '.') continue
    if (part === '..') {
      out.pop()
      continue
    }
    out.push(part)
  }
  return (p.startsWith('/') ? '/' : '') + out.join('/')
}

export function join(...parts: string[]): string {
  return normalize(parts.filter(Boolean).join('/'))
}

export function dirname(p: string): string {
  const idx = p.lastIndexOf('/')
  return idx <= 0 ? '/' : p.slice(0, idx)
}

export function basename(p: string): string {
  return p.slice(p.lastIndexOf('/') + 1)
}

export function resolve(...parts: string[]): string {
  return normalize(parts.join('/'))
}

export const sep = '/'
export const posix = { join, dirname, basename, resolve, sep }
export const win32 = posix
export default { join, dirname, basename, resolve, sep, posix, win32 }
