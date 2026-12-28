/**
 * 移动端 `iconv-lite` 替身。
 * 桌面端用它解 GBK/Big5 等非 UTF-8 页面；Android WebView（Chromium 内核）的
 * TextDecoder 原生就支持这些编码，直接转发即可，不用带 polyfill。
 *
 * 只实现 http.ts 用到的两个入口：encodingExists / decode。
 * 输入是 Buffer polyfill（Uint8Array 子类）或裸 Uint8Array。
 */

/** WHATWG 编码标准支持、且 TVBox 生态常见的标签；TextDecoder 对大小写不敏感 */
const SUPPORTED = [
  'utf-8',
  'utf8',
  'gbk',
  'gb2312',
  'gb18030',
  'big5',
  'shift_jis',
  'shift-jis',
  'sjis',
  'euc-kr',
  'euc-kr',
  'windows-1252',
  'latin1',
  'iso-8859-1',
  'ascii',
  'us-ascii',
  'windows-1251',
  'koi8-r',
  'big5-hkscs'
]

function normalizeLabel(label: string): string {
  const l = String(label ?? '')
    .toLowerCase()
    .trim()
  if (l === 'gb2312' || l === 'gbk' || l === 'gb18030') return 'gbk'
  if (l === 'latin1' || l === 'iso-8859-1' || l === 'ascii' || l === 'us-ascii') return 'windows-1252'
  if (l === 'utf8') return 'utf-8'
  return l
}

export function encodingExists(label: string): boolean {
  const enc = normalizeLabel(label)
  if (!enc) return false
  if (!SUPPORTED.includes(enc)) return false
  try {
    new TextDecoder(enc)
    return true
  } catch {
    return false
  }
}

export function decode(input: Uint8Array, label = 'utf-8'): string {
  const enc = normalizeLabel(label)
  try {
    return new TextDecoder(enc).decode(input)
  } catch {
    return new TextDecoder('utf-8').decode(input)
  }
}

export default { encodingExists, decode }
